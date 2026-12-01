import { defineRpcContract } from '@get-bb/plugin-sdk';
import { z } from 'zod';

export const stages = ['backlog', 'analysis', 'approval', 'development', 'testing', 'review', 'done', 'blocked'] as const;
export const stageLabels: Record<typeof stages[number], string> = {backlog:'Очередь',analysis:'Анализ',approval:'Согласование',development:'Разработка',testing:'Проверка',review:'Ревью тимлида',done:'Готово',blocked:'Заблокировано'};
export const statusNotificationSchema = z.object({id:z.string(),revision:z.number().int().positive(),stage:z.enum(stages)});
export type StatusNotification = z.infer<typeof statusNotificationSchema>;
export const roleSchema = z.enum(['lead','developer','tester']);
export const uploadedFileSchema = z.object({path:z.string().min(1).max(1000),name:z.string().trim().min(1).max(255),mimeType:z.string().max(200).optional(),sizeBytes:z.number().int().positive().max(25*1024*1024),type:z.enum(['localImage','localFile'])});
export const attachmentSchema = uploadedFileSchema.extend({id:z.string(),mimeType:z.string(),createdAt:z.string()});
export type Attachment = z.infer<typeof attachmentSchema>;
export type UploadedFile = z.infer<typeof uploadedFileSchema>;
export const models = {lead:{model:'gpt-6-astra',reasoningLevel:'xhigh'}, developer:{model:'gpt-6-sol',reasoningLevel:'high'},tester:{model:'gpt-6-luna',reasoningLevel:'max'}} as const;
export const projectSelectionSchema = z.object({projectId:z.string().min(1),environmentId:z.string().min(1)});
export const branchNameSchema = z.string().trim().max(200).refine(value=>
  !value || (value !== '@' && !value.startsWith('-') && !/[\x00-\x1f\x7f\s~^:?*\[\]\\]/u.test(value) && !value.includes('..') && !value.includes('@{') &&
    value.split('/').every(part=>part.length>0 && !part.startsWith('.') && !part.endsWith('.') && !part.endsWith('.lock'))),
  'Недопустимое имя Git-ветки. Проверьте пробелы, спецсимволы и компоненты пути.');
export const baseBranchSchema = branchNameSchema.refine(value=>value.length>0,'Укажите базовую Git-ветку.');
export const projectSelectionsSchema = z.array(projectSelectionSchema).min(1).refine(items=>new Set(items.map(item=>item.projectId)).size===items.length,'Проект можно выбрать только один раз.');
export const taskTargetSchema = projectSelectionSchema.extend({iteration:z.number().int().nonnegative().default(0),hostId:z.string().optional(),path:z.string().optional()});
export type ProjectSelection = z.infer<typeof projectSelectionSchema>;
export type TaskTarget = z.infer<typeof taskTargetSchema>;
export const reportSchema = z.object({summary:z.string().min(1).max(16000), checks:z.string().min(1).max(16000), weaknesses:z.string().min(1).max(16000), security:z.string().min(1).max(16000), performance:z.string().min(1).max(16000), verdict:z.enum(['pass','changes_requested','blocked'])});
export const runSchema = z.object({chatPausedAt:z.number().nullable().default(null),id:z.string(), role:roleSchema,projectId:z.string().default(''),environmentId:z.string().default(''),slot:z.number(),threadId:z.string().nullable(),status:z.enum(['starting','running','waiting','finishing','reported','stopped','failed']),scope:z.string(),materialVersion:z.number().int().nonnegative().default(0),planVersion:z.number(),iteration:z.number(),fastCycle:z.number().int().nonnegative().default(0),report:reportSchema.nullable(),createdAt:z.string()});
export const planExclusionsSchema = z.array(z.object({projectId:z.string().min(1),reason:z.string().trim().min(1).max(4000)})).refine(items=>new Set(items.map(item=>item.projectId)).size===items.length,'Проект исключён несколько раз');
export const planSchema = z.object({version:z.number(),text:z.string(),excludedProjects:planExclusionsSchema.default([]),createdAt:z.string(),approvedAt:z.string().nullable()});
export const createdFromSchema = z.object({taskId:z.string(),threadId:z.string(),requestId:z.string(),requestKey:z.string(),userRequest:z.string()});
export const taskSchema = z.object({
  reviewResumeFrom:z.number().int().nonnegative().optional(),
  createdFrom:createdFromSchema.nullable().default(null),id:z.string(),title:z.string(),description:z.string(),criteria:z.string(),projectId:z.string(),environmentId:z.string(),targets:z.array(taskTargetSchema).default([]),branchName:branchNameSchema.default(''),baseBranch:baseBranchSchema.default('staging'),analysisQueue:z.object({requestedAt:z.string(),reason:z.string(),blockingTaskIds:z.array(z.string())}).nullable().default(null),mode:z.enum(['standard','fast']).default('standard'),fastQueue:z.object({requestedAt:z.string(),reason:z.string(),blockingTaskIds:z.array(z.string()),kind:roleSchema,command:z.string()}).nullable().default(null),fastCycle:z.number().int().nonnegative().default(0),fastCommand:z.string().default(''),fastTestRequested:z.boolean().default(false),priority:z.enum(['low','normal','high','urgent']),stage:z.enum(stages),revision:z.number(),materialVersion:z.number().int().nonnegative().default(0),iteration:z.number(),plans:z.array(planSchema),approvedVersion:z.number().nullable(),attentionAcknowledgedKey:z.string().nullable().optional(),question:z.string().nullable(),questionRole:roleSchema.nullable().default(null),questionItems:z.array(z.object({id:z.string().min(1),text:z.string().min(1)})).default([]),questionContext:z.string().default(''),error:z.string().nullable(),summary:reportSchema.nullable(),manualCompletion:z.boolean().default(false),attachments:z.array(attachmentSchema).default([]),history:z.array(z.object({at:z.string(),text:z.string()})),runs:z.array(runSchema),createdAt:z.string(),updatedAt:z.string()});
export type Task = z.infer<typeof taskSchema>;
export type Run = z.infer<typeof runSchema>;
export type Report = z.infer<typeof reportSchema>;
export type Role = z.infer<typeof roleSchema>;
export const attentionItemSchema = z.object({id:z.string(),title:z.string(),kind:z.enum(['question','approval','error','blocked']),reason:z.string(),key:z.string(),threadIds:z.array(z.string())});
export type AttentionItem = z.infer<typeof attentionItemSchema>;
export const taskInput = z.object({title:z.string().trim().min(1).max(200),description:z.string().trim().min(1).max(24000),criteria:z.string().max(12000),projectId:z.string().min(1),environmentId:z.string().min(1),targets:projectSelectionsSchema.optional(),branchName:branchNameSchema.default(''),baseBranch:baseBranchSchema.default('staging'),mode:z.enum(['standard','fast']).default('standard'),priority:z.enum(['low','normal','high','urgent']),files:z.array(uploadedFileSchema).max(20).default([])});
const ref = z.object({id:z.string(),revision:z.number().int().min(1)});
export const chatQuestionSchema = z.object({taskId:z.string(),revision:z.number(),token:z.string(),context:z.string(),items:z.array(z.object({id:z.string(),text:z.string()})),closed:z.boolean(),canReply:z.boolean()});
export type ChatQuestion = z.infer<typeof chatQuestionSchema>;
export const rpcContract = defineRpcContract({
  chatQuestion:{input:z.object({threadId:z.string().min(1).max(100),token:z.string().regex(/^[a-f0-9]{64}$/)}),output:chatQuestionSchema.nullable()},
  board:{input:z.null(),output:z.object({tasks:z.array(taskSchema),archives:z.array(taskSchema),notifications:z.array(statusNotificationSchema),projects:z.array(z.object({id:z.string(),name:z.string()})),environments:z.array(z.object({id:z.string(),projectId:z.string(),label:z.string()}))})},
  notifications:{input:z.null(),output:z.object({items:z.array(statusNotificationSchema)})},
  attention:{input:z.null(),output:z.object({items:z.array(attentionItemSchema)})},
  notificationsSeen:{input:z.object({items:z.array(z.object({id:z.string().min(1).max(100),revision:z.number().int().positive()})).max(500)}),output:z.object({ok:z.boolean()})},
  detail:{input:z.object({id:z.string()}),output:taskSchema},
  threadTask:{input:z.object({threadId:z.string()}),output:taskSchema.nullable()},
  archiveDetail:{input:z.object({id:z.string()}),output:taskSchema},
  restore:{input:ref,output:taskSchema},
  attach:{input:ref.extend({files:z.array(uploadedFileSchema).min(1).max(20)}),output:taskSchema},
  detach:{input:ref.extend({attachmentId:z.string()}),output:taskSchema},
  create:{input:taskInput,output:taskSchema},
  edit:{input:ref.extend({title:z.string().trim().min(1).max(200),description:z.string().trim().min(1).max(24000),criteria:z.string().max(12000),priority:z.enum(['low','normal','high','urgent'])}),output:taskSchema},
  setTargets:{input:ref.extend({targets:projectSelectionsSchema}),output:taskSchema},
  setBranchName:{input:ref.extend({branchName:branchNameSchema,baseBranch:baseBranchSchema.optional()}),output:taskSchema},
  setMode:{input:ref.extend({mode:z.enum(['standard','fast'])}),output:taskSchema},
  requestFastTest:{input:ref,output:taskSchema},
  move:{input:ref.extend({stage:z.enum(stages)}),output:taskSchema},
  start:{input:ref,output:taskSchema},
  cancelAnalysis:{input:ref,output:taskSchema},
  reconcilePlanScope:{input:ref.extend({version:z.number().int().positive(),excludedProjects:planExclusionsSchema}),output:taskSchema},
  approve:{input:ref.extend({version:z.number().int().min(1)}),output:taskSchema},
  feedback:{input:ref.extend({chatQuestion:z.object({threadId:z.string().min(1).max(100),token:z.string().regex(/^[a-f0-9]{64}$/)}).optional(),text:z.string().trim().min(1).max(12000).optional(),answers:z.array(z.object({questionId:z.string().min(1),text:z.string().trim().min(1).max(12000)})).min(1).optional()}).refine(input=>(input.text!==undefined)!==(input.answers!==undefined),'Передайте либо комментарий, либо ответы на все вопросы.'),output:taskSchema},
  acknowledgeAttention:{input:ref.extend({key:z.string().min(1).max(200),reason:z.string().trim().min(1).max(4000)}),output:taskSchema},
  dismissQuestion:{input:ref,output:taskSchema},
  stop:{input:ref,output:taskSchema},
  resume:{input:ref,output:taskSchema},
  archive:{input:ref,output:z.object({ok:z.boolean()})},
});
