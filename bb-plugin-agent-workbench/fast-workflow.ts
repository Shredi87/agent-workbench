import type { Run, Task } from './shared';

export const fastRun = (task:Task,role:Run['role'])=>[...task.runs].reverse().find(run=>run.role===role&&run.fastCycle===task.fastCycle);
export const fastCurrent = (task:Task,run:Run)=>task.mode==='fast'&&run.fastCycle===task.fastCycle;

// Only a direct, positive request counts. Quoted logs and negations are not authorization.
export function requestsFastTest(text:string):boolean {
  let fence:string|null=null;
  const plain=text.split('\n').filter(line=>{
    const marker=/^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if(marker){if(!fence)fence=marker[0];else if(marker[0]===fence)fence=null;return false;}
    return !fence&&!/^\s*(?:>|\||\{|\[|(?:error|info|debug|warn)\s*:)/i.test(line);
  }).join(' ').replace(/`[^`]*`|"[^"]*"|«[^»]*»|“[^”]*”/g,' ').toLowerCase().replace(/ё/g,'е').trim();
  // A mixed or negative instruction is deliberately conservative: the explicit
  // UI action remains available, and quoted/debug text never grants testing.
  if(/(?<![\p{L}\p{N}_])(?:без|никаких|не)\s+[^,.!?;]{0,90}(?:тест[\p{L}]*|провер[\p{L}]*\s+тестами)/u.test(plain)||
     /тест[\p{L}]*\s+[^,.!?;]{0,40}(?:не\s|рано|позже|потом)/u.test(plain)||
     /(?:\b(?:no|not|without|skip|don't|do not)\b[^.!?;]{0,70}\btest\w*|\btest\w*\s+(?:later|not now))/u.test(plain))return false;
  if(/^(?:(?:давай|теперь|пожалуйста|нужны|нужно|хочу|запускай)\s+)*(?:тест|тесты|тестирование|tests?|testing)[.!?\s]*$/u.test(plain))return true;
  return /(?<![\p{L}\p{N}_])(?:(?:про|по|за)?тестир(?:уй(?:те)?|овать)|(?:запусти(?:те|ть)?|запускай(?:те)?|прогони(?:те)?|прогнать|проведи(?:те)?|провести)\s+(?:(?:все|существующие|существующее|доступные|регрессионные|автоматические)\s+)*тест[\p{L}]*|проверь(?:те)?\s+(?:существующими\s+)?тестами|(?:please\s+)?(?:run|execute)\s+(?:(?:the|existing|all)\s+)*tests?|(?:please\s+)?test\s+(?:this|it|the|these))(?![\p{L}\p{N}_])/u.test(plain);
}
