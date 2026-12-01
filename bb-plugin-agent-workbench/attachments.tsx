import { useEffect, useRef, useState } from "react";
import type { DragEvent } from "react";
import { useSdk } from "@get-bb/plugin-sdk/app";
import type { Attachment, UploadedFile } from "./shared";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const IMAGE_LIMIT = 10 * 1024 * 1024;
const FILE_LIMIT = 25 * 1024 * 1024;
const TOTAL_LIMIT = 100 * 1024 * 1024;
const COUNT_LIMIT = 20;

export const fileSize = (bytes: number) => bytes < 1024 ? `${bytes} Б` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} КБ` : `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
const imageAttachment = (file: Attachment) => file.type === "localImage" && IMAGE_TYPES.has(file.mimeType);

export function AttachmentInput({ projectId, count, totalBytes, disabled, onBusyChange, onUploaded }: {
  projectId: string;
  count: number;
  totalBytes: number;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
  onUploaded: (file: UploadedFile) => void;
}) {
  const sdk = useSdk();
  const input = useRef<HTMLInputElement>(null);
  const dropZone = useRef<HTMLDivElement>(null);
  const uploading = useRef(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);

  const add = async (files: File[]) => {
    if (!files.length || disabled || uploading.current || !projectId) return;
    setError("");
    if (count + files.length > COUNT_LIMIT) { setError(`Не более ${COUNT_LIMIT} вложений в задаче.`); return; }
    if (totalBytes + files.reduce((sum, file) => sum + file.size, 0) > TOTAL_LIMIT) { setError("Общий размер вложений не должен превышать 100 МБ."); return; }
    for (const file of files) {
      if (!file.size || file.size > FILE_LIMIT) { setError(`Файл «${file.name}» должен быть от 1 байта до 25 МБ.`); return; }
      if (IMAGE_TYPES.has(file.type) && file.size > IMAGE_LIMIT) { setError(`Изображение «${file.name}» не должно превышать 10 МБ.`); return; }
    }
    uploading.current = true;
    onBusyChange(true);
    try {
      for (let index = 0; index < files.length; index++) {
        const file = files[index];
        setProgress(`Загрузка ${index + 1} из ${files.length}: ${file.name}`);
        const uploaded = await sdk.projects.attachments.upload({ projectId, clientFile: file });
        onUploaded({ path: uploaded.path, name: uploaded.name, mimeType: uploaded.mimeType, sizeBytes: uploaded.sizeBytes, type: uploaded.type });
      }
      setProgress("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setProgress("");
    } finally {
      uploading.current = false;
      onBusyChange(false);
    }
  };
  const dragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    if (!disabled) setDragging(true);
  };
  const drop = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    setDragging(false);
    void add(Array.from(event.dataTransfer.files));
  };
  useEffect(() => {
    const dialog = dropZone.current?.closest(".awb-dialog");
    const paste = (event: globalThis.ClipboardEvent) => {
      if (!dialog || !(event.target instanceof Element) || !dialog.contains(event.target)) return;
      const files = Array.from(event.clipboardData?.files ?? []);
      if (!files.length) return;
      event.preventDefault();
      void add(files.map((file, index) => file.name ? file : new File([file], `Скриншот-${index + 1}.png`, { type: file.type })));
    };
    const drag = (event: globalThis.DragEvent) => {
      if (!dialog || !(event.target instanceof Element) || !dialog.contains(event.target) || !event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      setDragging(true);
    };
    const dropped = (event: globalThis.DragEvent) => {
      if (event.defaultPrevented || !dialog || !(event.target instanceof Element) || !dialog.contains(event.target) || !event.dataTransfer?.files.length) return;
      event.preventDefault();
      setDragging(false);
      void add(Array.from(event.dataTransfer.files));
    };
    document.addEventListener("paste", paste);
    document.addEventListener("dragover", drag);
    document.addEventListener("drop", dropped);
    return () => { document.removeEventListener("paste", paste); document.removeEventListener("dragover", drag); document.removeEventListener("drop", dropped); };
  });
  return <div ref={dropZone} className={"awb-attachment-drop" + (dragging ? " awb-attachment-dragging" : "")} onDragOver={dragOver} onDragLeave={() => setDragging(false)} onDrop={drop}>
    <input ref={input} type="file" multiple className="awb-visually-hidden" aria-label="Выбрать файлы для вложения" onChange={(event) => { void add(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
    <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()} disabled={disabled || count >= COUNT_LIMIT || !projectId}><Icon name="Paperclip" className="size-3.5" /> Прикрепить файлы</Button>
    <span>Перетащите файлы сюда или вставьте скриншот (⌘V)</span>
    {progress && <span className="awb-attachment-progress" role="status">{progress}</span>}
    {error && <span className="awb-form-error" role="alert">{error}</span>}
  </div>;
}

export function StoredAttachment({ attachment, projectId, canRemove, disabled, onRemove }: { attachment: Attachment; projectId: string; canRemove: boolean; disabled: boolean; onRemove: () => void }) {
  const sdk = useSdk();
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState(false);
  useEffect(() => {
    if (!imageAttachment(attachment)) return;
    let disposed = false;
    let objectUrl: string | null = null;
    void sdk.projects.attachments.read({ projectId, path: attachment.path }).then((result) => {
      if (disposed || !IMAGE_TYPES.has(result.mimeType) || result.sizeBytes > IMAGE_LIMIT) return;
      objectUrl = URL.createObjectURL(new Blob([new Uint8Array(result.bytes)], { type: result.mimeType }));
      setUrl(objectUrl);
    }).catch((cause) => { if (!disposed) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { disposed = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [sdk, projectId, attachment.id, attachment.path, attachment.mimeType, attachment.type]);
  const download = async () => {
    if (downloading) return;
    setDownloading(true); setError("");
    let objectUrl: string | null = null;
    try {
      const result = await sdk.projects.attachments.read({ projectId, path: attachment.path });
      objectUrl = URL.createObjectURL(new Blob([new Uint8Array(result.bytes)], { type: "application/octet-stream" }));
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = attachment.name;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { if (objectUrl) { const downloadUrl = objectUrl; setTimeout(() => URL.revokeObjectURL(downloadUrl), 30_000); } setDownloading(false); }
  };
  return <li className="awb-attachment-item">
    {url && <img className="awb-attachment-image" src={url} alt={attachment.name} />}
    <div className="awb-attachment-meta"><strong title={attachment.name}>{attachment.name}</strong><span>{fileSize(attachment.sizeBytes)}</span>{error && <span className="awb-form-error" role="alert">{error}</span>}</div>
    <Button type="button" variant="outline" size="sm" onClick={() => void download()} disabled={downloading}>{downloading ? "Скачиваю…" : "Скачать"}</Button>
    {canRemove && <Button type="button" variant="outline" size="sm" onClick={onRemove} disabled={disabled}>Удалить</Button>}
  </li>;
}
