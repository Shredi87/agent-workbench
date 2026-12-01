import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export type SelectedProject = { projectId: string; environmentId: string };
type Project = { id: string; name: string };
type Environment = { id: string; projectId: string; label: string };

export function ProjectSelector({ projects, environments, value, onChange, disabled = false, requiredProjectId, open }: {
  projects: Project[];
  environments: Environment[];
  value: SelectedProject[];
  onChange: (value: SelectedProject[]) => void;
  disabled?: boolean;
  requiredProjectId?: string;
  open?: boolean;
}) {
  const [search, setSearch] = useState("");
  useEffect(() => { if (open) setSearch(""); }, [open]);
  const needle = projects.length > 6 ? search.trim().toLocaleLowerCase("ru-RU") : "";
  const shown = projects.filter((project) => !needle || project.name.toLocaleLowerCase("ru-RU").includes(needle) || value.some((item) => item.projectId === project.id));
  const toggle = (projectId: string) => {
    if (value.some((item) => item.projectId === projectId)) {
      if (projectId !== requiredProjectId) onChange(value.filter((item) => item.projectId !== projectId));
    } else {
      onChange([...value, { projectId, environmentId: environments.find((env) => env.projectId === projectId)?.id ?? "" }]);
    }
  };
  return <fieldset className="awb-project-selector" disabled={disabled}>
    <legend>Проекты и окружения</legend>
    <p>Выберите один или несколько проектов и окружение для каждого. Первый проект — основной для тимлида и общих вложений.</p>
    {projects.length > 6 && <Input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Найти проект" aria-label="Найти проект" />}
    <div className="awb-project-options">
      {shown.map((project) => {
        const index = value.findIndex((item) => item.projectId === project.id);
        const selected = index >= 0;
        return <div className="awb-project-option" key={project.id}>
          <label className="awb-project-check"><input type="checkbox" checked={selected} disabled={project.id === requiredProjectId || disabled} onChange={() => toggle(project.id)} /><span>{project.name}</span>{index === 0 && <small>Основной</small>}</label>
          {selected && <select className="awb-select" value={value[index].environmentId} aria-label={`Окружение проекта ${project.name}`} required onChange={(event) => onChange(value.map((item) => item.projectId === project.id ? { ...item, environmentId: event.target.value } : item))}><option value="">Выберите окружение</option>{environments.filter((env) => env.projectId === project.id).map((env) => <option key={env.id} value={env.id}>{env.label}</option>)}</select>}
        </div>;
      })}
      {!shown.length && (projects.length ? <div role="status"><p>По запросу «{search.trim()}» совпадений нет. Всего доступно проектов: {projects.length}.</p><Button type="button" variant="outline" onClick={() => setSearch("")}>Показать все проекты</Button></div> : <p role="status">Список проектов пока недоступен. Обновите доску.</p>)}
    </div>
  </fieldset>;
}
