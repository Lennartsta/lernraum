import { protectedCase } from "../content/catalog.js";
// The plan is a projection, never a new progress record. All days are Berlin
// calendar days. A counted lesson is an exercise result, not an exam forecast.
import { LEARNING_PATHS, LESSON_INDEX, getLearningStep, cardById, learningPathById } from "../content/catalog.js";
import { getRichTask } from "../content/catalog.js";
import { goalForLesson } from "../content/catalog.js";
import { goalState } from "./lernziele.js";
import { practiceEvidence } from "./practice-evidence.js";
import { voluntaryExamItems } from "./exam-scope.js";
import { examStudyDeadline } from "./exam-schedule.js";
import { berlinDayBounds, berlinTodayIso, getExamAgenda, studyAgenda, getFlashcardQueue, normalizeFocusCourses, skillExamWeight } from "./learning-engine.js";
import { isProductionTask, isReady, nextGap } from "./practice-kind.js";
import { dailyCardLimit, flashcardDayGoal } from "./flashcard-day-goal.js";
import { FLASHCARDS } from "../content/catalog.js";
import { ownDay, ownMinutes, paceOf, studyPace } from "./study-pace.js";
import { collectDiagnosticSignals, skillErrorPriority, taskErrorPriority } from "./error-priority.js";
import { MAX_DAY_GOAL_MINUTES } from "./guided-progress.js";

const day = 86400000;
// An den letzten beiden Tagen vor einer Klausur beginnt keine neue Lektion (FRESH_STOP in guided-learning.js).
const lastDays = 2;
const deadlineBudget = 60;
const sum = (list,f) => list.reduce((n,item) => n+f(item),0);
const cost = r => r.minutes;
const byDeadline = (a,b) => a.daysLeft-b.daysLeft;
const batch = n => Math.ceil(n/2);
const dayOf = (today,i) => new Date(Date.parse(today)+i*day).toISOString().slice(0,10);
const inBlock = (exam,i) => i >= exam.start && i < exam.daysLeft;
const workload = e => sum(e.tasks,cost) + batch(e.cards.length);
function add(t,row) {
  const last=t.rows.at(-1);
  if (row.kind==="cards" && last?.kind==="cards" && last.examId===row.examId &&
      last.count+row.count<=20 && last.count%2===0) {
    last.count+=row.count;
    last.minutes+=row.minutes;
    last.due+=row.due;
    last.cardIds.push(...row.cardIds);
    if (last.courseId!==row.courseId || row.mixed) last.mixed=true;
    if (last.href!=="karten") last.href="karten/tagesplan/"+last.cardIds.join(",");
    if (last.due && last.due<last.count) last.title="Fällige und neue Karten";
  } else t.rows.push(row);
  t.minutes += row.minutes;
  t[row.kind] += row.count;
  t.due += row.due || 0;
  if (row.calculation && row.kind === "practice") t.calculation++;
}
function empty(date) {
  return {date,minutes:0,cards:0,due:0,learn:0,practice:0,calculation:0,review:0,rows:[]};
}

// Niemand lernt wirklich jeden Tag: Je volle Woche bis zur Klausur bleibt ein Tag frei.
const learningDays = daysLeft => daysLeft-Math.floor(daysLeft/7);

// Expected study time per calendar day: everything due up to an exam has to fit
// into the days until then. Exam-day entries (daysLeft === 0) do not carry into
// future daily rates. The days right before an exam count, because repeats are
// already priced in and later subjects continue on them. New lessons do not start
// there, so they have to fit into the days before. Without this the need looked too
// small for weeks and jumped on the eve of the exam. One more day stays free, because a
// missed evening right before that stop would cost a whole lesson.
function dayNeed(exams, spent, pace) {
  let need=0, before=0;
  for (const e of exams.slice().sort(byDeadline)) {
    if (!(e.daysLeft>0)) continue;
    const {expected=0, expectedFresh=0}=e, days=learningDays(e.daysLeft);
    if (expectedFresh > 0) need=Math.max(need,(before+expectedFresh+spent*pace)/Math.max(1,days-lastDays-1));
    before+=expected;
    if (before) need=Math.max(need,(before+spent*pace)/days);
  }
  return need;
}

// Forward placement against backward deadlines. No persistent backlog: missed
// work stays open, but only the remaining days enter tomorrow's denominator.
export function spreadStudyLoad({today, budget, spent=0, cardCount=0, exams=[], pace:own, fillToday=false, maxBudget=Infinity}) {
  const days = Array.from({length:Math.max(1,...exams.map(e=>e.daysLeft))},(_,i)=>empty(dayOf(today,i)));
  const sorted = exams.slice().sort(byDeadline);
  const queues = [], blocks = [];
  for (const input of sorted) {
    let block=blocks.at(-1);
    if (!block || input.daysLeft > block[0].daysLeft+14) {
      block=[];
      blocks.push(block);
    }
    const e={...input, tasks:input.tasks.slice(), cards:input.cards.slice(), checks:input.checks.slice(),
      buffer:Math.min(2,input.daysLeft), start:blocks.length>1 ? blocks.at(-2).at(-1).daysLeft+1 : 0,
      minutes:0, shortfall:0};
    block.push(e);
    queues.push(e);
  }
  let required=0, late=false, todayPace=0;
  const need=dayNeed(queues,spent,own?.all ?? 1);
  let coreRowsCount=null, coreTaskMinutes=null;
  for (const block of blocks) {
    // Do not squeeze a new chapter between a mock and an exam, even when several
    // modules are close together. Later blocks never consume the earlier pot.
    const regular = days.map((_,i)=>i).filter(i=> i>=block[0].start &&
      !block.some(e=>i>=e.daysLeft-e.buffer && i<=e.daysLeft));
    let prefix=0;
    for (const e of block) {
      e.slots=regular.filter(i=>i<e.daysLeft);
      const cost = workload(e);
      if (!e.slots.length && (e.tasks.length || e.cards.some(c=>!c.review))) {
        late=true;
        // Nothing but the last days is left: use them for the open topics instead of
        // promising a five-minute goal next to a warning.
        if (e.lastCall && e.tasks.length) e.slots=days.map((_,i)=>i).filter(i=>i>=e.start && i<Math.max(1,e.daysLeft));
      }
      if (e.slots.length) {
        prefix+=cost;
        required=Math.max(required,Math.ceil((prefix+(e.slots[0]===0 ? spent : 0))/e.slots.length));
      }
    }
    // Fill up to the day goal. A tight deadline may raise that, but not without limit:
    // right before an exam `required` alone would list several hours for one day.
    const blockBudget = fillToday ? Math.min(maxBudget, Math.max(budget, Math.min(required, deadlineBudget))) : budget;
    for (let i=block[0].start;i<Math.max(1,block.at(-1).daysLeft);i++) {
      const target=days[i];
      const active=block.filter(e=>inBlock(e,i) || (!i && !e.daysLeft));
      const free=(e)=>Math.max(0, Math.min(blockBudget-(i===0 ? spent : 0),e?.maxToday??Infinity)-target.minutes);
      const fitsClock = (e,row) => e.maxToday == null ||
        sum(target.rows, task => ownMinutes(own,task)) + ownMinutes(own,row) <= e.maxToday;
      for (const e of active) {
        for (const check of e.checks.filter(row=>row.on===i)) {
          const {on,...row}=check;
          if (row.minutes<=free(e) && fitsClock(e,row)) add(target,row);
          else e.shortfall+=row.minutes;
        }
      }
      const teaching=active.filter(e=>e.slots.includes(i) && workload(e));
      let total=0, pace=0;
      for (const e of teaching) {
        e.left=e.slots.filter(k=>k>=i).length;
        total+=workload(e);
        pace=Math.max(pace,Math.ceil((total+(!i?spent:0))/e.left));
      }
      // Leave one additional recall slot per newly introduced A card. The actual
      // next interval and difficulty are unknown until it is rated. This is
      // pacing headroom only, not a fabricated second due date or receipt.
      const introduced=!i && teaching.length ? cardCount/teaching[0].left : 0;
      const headroom=Math.ceil((introduced+sum(teaching,e=>e.cards.filter(c=>!c.review).length/e.left))/2);
      const paceWithRecall=pace+headroom;
      if (i===0) {
        const checksToday=sum(active,e=>sum(e.checks.filter(row=>row.on===0),cost));
        todayPace=Math.max(todayPace,paceWithRecall,checksToday ? spent+checksToday : 0);
      }
      let limit=Math.max(0,paceWithRecall-(!i?spent:0));
      const room=(e)=>Math.min(free(e),limit-target.minutes);
      // Taking cards first must not spend the time promised for exercises.
      const maxCards=teaching.some(q=>q.tasks.length) ? 2*Math.ceil(Math.min(blockBudget,pace+headroom)/3)-(i?0:cardCount) : Infinity;
      function placeCards(e,n) {
        n=Math.min(n,maxCards-target.cards);
        while (n>0 && free(e)) {
          const picked=e.cards.splice(0,Math.min(n,20,free(e)*2));
          if (!picked.length) break;
          n-=picked.length;
          const due=picked.filter(c=>c.review).length;
          add(target,{kind:"cards",examId:e.id,courseId:picked[0].courseId,mixed:picked.some(c=>c.courseId!==picked[0].courseId),count:picked.length,
            cardIds:picked.map(c=>c.id),due,minutes:batch(picked.length),
            title:due===picked.length ? "Fällige Karten" : due ? "Fällige und neue Karten" : "Neue Karten",
            href:e.resume ? "karten" : "karten/tagesplan/"+picked.map(c=>c.id).join(",")});
        }
      }
      // A due backlog is not allowed to crowd out every exercise. Offer the
      // work first, so returning after a card block cannot restart the quota.
      const pressure=teaching[0]?.left<=3;
      teaching.sort((a,b)=>Number(!!a.tasks[0]?.retry)-Number(!!b.tasks[0]?.retry) ||
        Number(!!b.tasks[0]?.resume)-Number(!!a.tasks[0]?.resume) ||
        (pressure ? byDeadline(a,b) : workload(b)/b.left-workload(a)/a.left || byDeadline(a,b)));
      const overdue=active.filter(e=>e.cards[0]?.review);
      const cardQuota=Math.max(0,Math.ceil((introduced+sum(teaching,e=>e.cards.length/e.left))/2)-(i?0:cardCount/2));
      function placeTask(reserve) {
        const e=teaching.find(q=>q.tasks.length && q.tasks[0].on<=i && q.tasks[0].minutes<=free(q) && fitsClock(q,q.tasks[0]) &&
          (q.tasks[0].minutes<=room(q)-reserve ||
            (!target.practice && !target.learn && (!spent || i) && room(q)>0) ||
            (pressure && !reserve && (!spent || i))));
        if (!e) return false;
        const {on,resume,retry,...task}=e.tasks.shift();
        add(target,task);
        return true;
      }
      const reserve=overdue.length ? Math.min(cardQuota,Math.ceil(Math.min(budget,limit)/4)) : Math.ceil(cardQuota);
      while (room()>0 && placeTask(reserve));
      if (pressure && !overdue.length) while (placeTask(0));
      const available=(e)=>teaching.length ? Math.max(0,room(e)) : free(e);
      for (const e of overdue) {
        const n=e.cards.filter(c=>c.review).length;
        const space=Math.max(available(e),target.learn+target.practice && !target.due && free(e)>0 ? 1 : 0);
        if (space>0) placeCards(e,Math.min(n,space*2));
      }
      if (!teaching.length) continue;
      if (!pressure && !overdue.length) {
        let quota=Math.min(cardQuota,room());
        for (const e of teaching) {
          const n=Math.min(quota*2,Math.max(0,room(e))*2,e.cards.length);
          if (n>0) { placeCards(e,n); quota-=batch(n); }
        }
      }
      while (room()>0 && placeTask(0));
      for (const e of teaching) {
        if ((!cardCount || i || !teaching.some(q=>q.tasks.length)) && e.cards.length && room(e)>0) placeCards(e,Math.min(e.cards.length,room(e)*2));
      }
      if (i===0) {
        coreRowsCount=target.rows.length;
        coreTaskMinutes=target.minutes;
        if (fillToday && blockBudget>paceWithRecall) {
          limit=Math.max(0,blockBudget-spent);
          while (room()>0 && placeTask(0));
        }
      }
    }
  }
  const summary=queues.map(e=>{
    const {tasks,cards,checks,slots,left,start,resume,lastCall,expected,expectedFresh,...out}=e;
    out.shortfall+=workload(e);
    out.minutes=sum(days[0].rows.filter(r=>r.examId===e.id),cost);
    return out;
  });
  const {rows:todayRows,date,...todayData}=days[0];
  const total=sum(summary,e=>e.total), covered=sum(summary,e=>e.covered);
  const shortfall=sum(summary,e=>e.shortfall);
  // Today's scheduled work is the target at a feasible pace. With a backlog,
  // keep this day's uncapped pace visible rather than closing at a low budget.
  const goalMinutes=Math.max(spent+todayData.minutes,shortfall ? todayPace : 0);
  const coreTodayRows=coreRowsCount===null ? todayRows : todayRows.slice(0,coreRowsCount);
  const coreMinutes=coreTaskMinutes===null ? todayData.minutes : coreTaskMinutes;
  return {today,budget,spent,goalMinutes,...todayData,todayRows,coreTodayRows,coreMinutes,days,exams:summary,
    required:late?null:required,need,shortfall,
    total,covered,independent:sum(summary,e=>e.independent),remaining:total-covered};
}

// Mobile and offline share these routeable, locally scored lesson activities.
// An ID can be displayed in two lessons but can only earn one planning receipt.
function practiceChoices(path, voluntary) {
  const result=[];
  for (const id of new Set([...path.practice,...path.pool])) {
    if (protectedCase(id) || voluntary.has(id) || LESSON_INDEX.lessonOf.get(id)!==path.id) continue;
    const step=getLearningStep(path.id,id), kind=step?.kind;
    if (!["quick","rich","generator"].includes(kind)) continue;
    const rich=kind==="rich" && getRichTask(id);
    if (rich && (rich.paperOnly || rich.enrichmentOnly || ["case","open-operator"].includes(rich.type))) continue;
    const production=isProductionTask(id,path.id);
    const href=kind==="generator" ? "generator/"+id+"/3" : (rich?"richtask/":"aufgabe/")+id;
    result.push({id,production,href,minutes:step.minutes,title:step.title,calculation:production && rich?.type!=="booking"});
  }
  return result;
}

// Dieselbe Reihenfolge wie in „Heute“: zuerst Aufgaben, die eine Klausurlücke schließen.
const gapFirst = (state, list) => {
  const gap = nextGap(state, list.map(c => c.id));
  return list.find(c => c.id === gap) ?? list[0];
};

function planningHistory(state,now,today,plannedCourses) {
  const seen=new Map(), checked=new Map(), independentDays=new Map();
  const rated=new Set(), ratedForPlan=new Set();
  const countWork=(id,minutes,courseId)=>{
    if (plannedCourses.has(courseId)) seen.set(id,minutes);
  };
  const { startMs, endMs } = berlinDayBounds(now);
  const isToday=at=>at>0 && at<=now && at>=startMs && at<endMs;
  const note=(id,at,outcome)=>{
    if (outcome==="independent") {
      if (!independentDays.has(id)) independentDays.set(id, new Set());
      independentDays.get(id).add(berlinTodayIso(at));
    }
    const prev=checked.get(id);
    if (!prev || at>prev.at || (at===prev.at && outcome!=="independent")) checked.set(id,{at,outcome});
  };
  const guided=state.guided || {};
  for (const o of practiceEvidence({guided:{...guided,reviews:guided.reviews||{}}})) {
    if (!(o.at>0 && o.at<=now)) continue;
    const legacy=state.records?.[o.id];
    const stale=legacy?.lastAttempt>o.at && legacy.lastAttempt<=now;
    const produced=isProductionTask(o.id,o.pathId);
    note(o.pathId,stale?legacy.lastAttempt:o.at,stale?"unknown":
      o.outcome==="independent"&&!produced ? "correct" : o.outcome);
    if (isToday(o.at)) countWork(o.id,getLearningStep(o.pathId,o.id).minutes,learningPathById.get(o.pathId)?.courseId);
  }
  for (const p of LEARNING_PATHS) {
    const done=state.basicsDone?.[p.id];
    if (!done?.skippedViaMastery && (isToday(done?.completedAt) || isToday(done?.pathFinishedAt) || done?.attemptDay===today)) {
      countWork(p.id,getLearningStep(p.id,p.id).minutes,p.courseId);
    }
    const goal=goalForLesson(p.id);
    if (goal) {
      const progress=goalState(state,goal,now);
      for (const e of progress.evidence) {
        note(p.id,e.at,e.independent?"independent":"helped");
        if (isToday(e.at)) countWork(goal.id+":"+e.id,goal.cases.find(t=>t.id===e.id)?.minutes || 5,p.courseId);
      }
      if (progress.record?.missed) note(p.id,progress.record.missed,"missed");
    }
  }
  for (const run of Object.values(guided.sessions||{})) {
    for (const s of run.steps) {
      if (!s.done || s.skipped || s.cards) continue;
      const completedAt = s.doneAt ?? run.startedAt;
      if (!isToday(completedAt)) continue;
      const step=getLearningStep(s.path||run.id,s.id);
      if (step) countWork(s.id,step.minutes,learningPathById.get(s.path||run.id)?.courseId);
    }
  }
  for (const [id,r] of Object.entries(state.flashcards||{})) {
    const card=cardById.get(id);
    if (!card || !isToday(r?.lastReview)) continue;
    rated.add(id);
    if (plannedCourses.has(card.courseId)) ratedForPlan.add(id);
  }
  for (const run of state.runs||[]) {
    if (!isToday(run?.finished) || !Array.isArray(run.results)) continue;
    for (const item of run.results) {
      if (!item?.id) continue;
      const id=String(item.id).replace(/^rt:/,""), path=LESSON_INDEX.lessonOf.get(id);
      const step=path && getLearningStep(path,id);
      if (step && (item.answered===true || (!item.isRich && Object.values(item.values||{}).some(v=>String(v??"").trim())))) {
        countWork(id,step.minutes,learningPathById.get(path)?.courseId);
      }
    }
  }
  // In an unfinished daily pair the remaining card still owns the minute.
  const odd=Object.keys(state.dailyLog?.[today]?.completed||{}).filter(id=>id.startsWith("kartenblock:") &&
    id.slice("kartenblock:".length).split(",").filter(key=>ratedForPlan.has(key)).length%2).length;
  const cardCount=ratedForPlan.size+odd;
  const spent=sum([...seen.values()],x=>x)+(state.flashcardSprint?.mode==="tagesplan" ? Math.floor(cardCount/2) : batch(cardCount));
  return {seen,checked,spent,independentDays,taskMinutes:sum([...seen.values()],x=>x),rated,numberRated: ratedForPlan.size};
}

// Open topics are only part of a real day: cards, warm-up questions and repeats of
// solved topics take more than half as long again. Those repeats run out in the last
// week.
const REVIEW_FACTOR = 1.6;

// Share of attempts that succeed. Few attempts say little, so the forecast starts
// from three in four and moves with the learner's latest answers.
function expectedHitRate(state) {
  const recent=(state.attemptTrail?.events || []).filter(e=>e.k==="attempt").slice(-60);
  return Math.max(.4,(15+recent.filter(e=>e.ok).length)/(20+recent.length));
}

// Explicit budgets are capacity scenarios. The live plan always calculates
// the lesson pace separately from the FSRS allowance and session duration.
export function studyLoad(state,{now=Date.now(),budget=20,course="",daily=false,cardGoal=null,fillToday=false}={}) {
  const today=berlinTodayIso(now);
  const focus=course?[course]:normalizeFocusCourses(state.focusCourses);
  const agenda=(daily ? studyAgenda : getExamAgenda)(state,now).map(exam=>({
    exam,courses:exam.courses.filter(c=>!focus || focus.includes(c))
  })).filter(({exam,courses})=>!exam.planningClosed && courses.length);
  const plannedCourses=new Set(agenda.filter(({exam:{daysLeft}})=>Number.isInteger(daysLeft) && daysLeft>=0 && daysLeft<=366)
    .flatMap(({courses})=>courses));
  const history=planningHistory(state,now,today,plannedCourses);
  const signals=collectDiagnosticSignals(state,{focus:[...plannedCourses],now});
  const voluntary=voluntaryExamItems(state,now);
  const hitRate=expectedHitRate(state);
  const pace=studyPace(state);
  const exams=[], undated=[], deferred=[];
  for (const {exam,courses} of agenda) {
    const base={id:exam.id,title:exam.title,courses,provisional:!!exam.provisional};
    const distance=exam.daysLeft;
    if (!Number.isInteger(distance) || distance<0) { undated.push(base); continue; }
    // Bound calendar allocation on restored profiles with distant placeholder dates.
    if (distance>366) { deferred.push({...base,date:exam.appointment.date}); continue; }
    const paths=LEARNING_PATHS.filter(p=>courses.includes(p.courseId)).sort((a,b)=>a.order-b.order);
    const foundations = new Set(paths.flatMap(path => path.prerequisites));
    const tasks=[], checks=[], cards=[], probes=[], retries=[];
    let covered=0, independent=0, confirmed=0;
    const recalls=[];
    for (const path of paths) {
      const seen=history.checked.get(path.id);
      const done=state.basicsDone?.[path.id];
      const solved=["independent","helped","correct"].includes(seen?.outcome);
      if (solved) covered++;
      if (seen?.outcome==="independent") independent++;
      const label={examId:exam.id,courseId:path.courseId,pathId:path.id,skillId:path.skillId,count:1};
      const choices=practiceChoices(path,voluntary);
      const candidate=choices.find(c=>c.production) || choices[0];
      if (!candidate) continue;
      const probe=choices.find(c=>c.id.startsWith("rt-probe-")) || candidate;
      probes.push({...label,...probe,kind:"review"});
      if (seen?.outcome==="independent") {
        const repeated=history.independentDays.get(path.id)?.size >= 2;
        if (repeated) confirmed++;
        // One independent application is progress. Prefer a different problem
        // on a later Berlin day before calling this skill confirmed.
        if (daily && !repeated && berlinTodayIso(seen.at)!==today) {
          const others=choices.filter(c=>c.production && !state.guided?.observations?.[c.id] && isReady(state,c.id));
          const other=gapFirst(state,others);
          if (other) recalls.push({...label,...other,kind:"review",on:0});
        }
        continue;
      }
      if (solved && !candidate.production && seen.outcome==="correct") continue;
      // A test attempt alone must not remove a lesson from a prerequisite chain.
      const inChain = path.prerequisites.length || foundations.has(path.id);
      if ((!seen || inChain) && !done?.checkPassed && !done?.pathFinishedAt) {
        tasks.push({...label,kind:"learn",on:history.seen.has(path.id)?1:0,title:path.title,minutes:getLearningStep(path.id,path.id).minutes,href:"basics/"+path.id});
      }
      const alternatives=choices.filter(c=>!state.guided?.observations?.[c.id] && isReady(state,c.id));
      const next=(seen ? gapFirst(state,alternatives.filter(c=>c.production)) : alternatives.find(c=>c.production)) || (candidate.production?candidate:alternatives[0]) || candidate;
      if (next.href.startsWith("generator/")) {
        const prev=state.generatorHistory?.[next.id]?.lastSeed || 100;
        next.href+="/"+(prev%999999+1);
      }
      const retry=seen && berlinTodayIso(seen.at)===today;
      // „Heute“ wiederholt mit der kürzesten eigenen Rechnung, nicht noch einmal mit derselben Aufgabe.
      const again=Math.min(next.minutes,...choices.filter(c=>c.production && c.id!==next.id).map(c=>c.minutes));
      (seen ? retries : tasks).push({...label,kind:"practice",...next,again,resume:history.seen.has(path.id),
        retry:!!seen,on:retry || history.seen.has(next.id)?1:0});
    }
    // Do not let a missed first exercise hold all other lessons hostage.
    retries.sort((a,b)=>history.checked.get(a.pathId).at-history.checked.get(b.pathId).at);
    const oldest = retries[0] && history.checked.get(retries[0].pathId);
    if (!(daily ? history.taskMinutes : history.spent) && oldest && oldest.at < now-3*day &&
        !["helped","correct"].includes(oldest.outcome) &&
        !tasks.some(t => t.kind==="learn" && t.pathId===retries[0].pathId)) {
      const old=retries.shift();
      tasks.unshift({...old,retry:false});
    }
    retries.sort((a,b)=>taskErrorPriority(signals,b.id,b.skillId)-taskErrorPriority(signals,a.id,a.skillId) ||
      history.checked.get(a.pathId).at-history.checked.get(b.pathId).at);
    recalls.sort((a,b)=>taskErrorPriority(signals,b.id,b.skillId)-taskErrorPriority(signals,a.id,a.skillId));
    tasks.push(...retries,...recalls);
    if (!daily) for (const courseId of courses) {
      const deck=getFlashcardQueue(state,[...cardById.values()],{courseId,mode:"lernen",limit:cardById.size,now});
      for (const c of deck) {
        const review=Boolean(state.flashcards?.[c.id]?.reps);
        if (history.rated.has(c.id)) continue;
        if (review || c.priority==="A") cards.push({id:c.id,courseId,review});
      }
    }
    const order=new Map(paths.flatMap((p,i)=>p.allCards.map(id=>[id,i])));
    cards.sort((a,b)=>Number(b.review)-Number(a.review) ||
      (a.review ? 0 : (order.get(a.id)??999)-(order.get(b.id)??999)));
    const rawDeadline=examStudyDeadline(exam.appointment);
    const deadline=exam.provisional && rawDeadline===null ? examStudyDeadline({date:dayOf(today,distance)}) : rawDeadline;
    // Forecast only: a wrong answer leaves the topic open, so count the expected number
    // of attempts. A solved topic returns on a later day while there is time for that.
    // A topic solved before and missed last time needs a refresher, not a first pass.
    const passes=row=>row.kind!=="practice" ? 0 : history.independentDays.get(row.pathId)?.size ? .5 : 1;
    const planned=row=>row.kind==="learn" ? row.minutes : (row.minutes*passes(row)+(row.again ?? row.minutes)*Math.min(1,distance/14))/hitRate;
    // The learner's own pace: topics by kind, the repeats and cards around them on average.
    const effort=row=>planned(row)*(paceOf(pace,row)+(REVIEW_FACTOR-1)*Math.min(1,distance/7)*pace.all);
    const freshPaths=new Set(tasks.filter(row=>row.kind==="learn").map(row=>row.pathId));
    const isFresh=row=>freshPaths.has(row.pathId);
    // What can no longer be started today does not raise today's goal either.
    // Topics already solved once drop out of the list above, yet their repeat is still due
    // before the exam. Without it the goal shrank to 15 minutes while reviews piled up.
    const listed=new Set(tasks.map(row=>row.pathId));
    const repeats=sum(paths.filter(path=>!listed.has(path.id)),path=>{
      const review=state.guided?.reviews?.[path.id];
      const indDays=history.independentDays.get(path.id)?.size ?? 0;
      const needsSecond=history.checked.get(path.id)?.outcome==="independent" && indDays < 2 && distance >= 1;
      const hasDueReview=Boolean(review && !review.resolved && review.dueAt < deadline);
      if (!hasDueReview && !needsSecond) return 0;
      const minutes=practiceChoices(path,voluntary).filter(c=>c.production).map(c=>c.minutes);
      return minutes.length ? Math.min(...minutes)*pace.all*(indDays >= 2 ? .75/hitRate : 1/hitRate) : 0;
    });
    const expected=repeats+sum(distance>lastDays ? tasks : tasks.filter(row=>!isFresh(row)),effort);
    const expectedFresh=distance>lastDays ? sum(tasks.filter(isFresh),effort) : 0;
    const maxToday=distance?undefined:Math.max(0,Math.floor((deadline-now)/60000));
    for (let n=0;n<(distance?2:3);n++) {
      const on=distance-2+n;
      const check=probes.find(p=>p.id.startsWith("rt-probe-") && !checks.some(c=>c.id===p.id)) ||
        probes.find(p=>!checks.some(c=>c.id===p.id));
      if (!check) continue;
      checks.push({...check,on});
    }
    // Too late for every topic: the ones that earn the most points come first.
    const lastCall=daily && distance<=2;
    if (lastCall) tasks.sort((a,b)=>skillExamWeight(b.skillId)-skillExamWeight(a.skillId) ||
      skillErrorPriority(signals,b.skillId)-skillErrorPriority(signals,a.skillId));
    exams.push({...base,expected,expectedFresh,maxToday,lastCall,date:exam.appointment?.date ?? null,daysLeft:distance,suggested:exam.appointment===exam.suggestion,
      total:paths.length,covered,independent,confirmed,remaining:paths.length-covered,checks:checks.filter(c=>c.on>=0 && !(c.on===0 && history.seen.has(c.id))),tasks,cards,resume:!!state.flashcardSprint,
      mockHref:"faecher/"+courses[0]+"/klausur"});
  }
  const spent=daily ? history.taskMinutes : history.spent;
  const budgetInfo=daily && cardGoal ? dailyTaskBudget(state,{today,exams,pace,spent,cardGoal}) : null;
  const limit=budgetInfo ? budgetInfo.budget
    : Number.isFinite(budget)?Math.max(0,Math.floor(budget)):20;
  return {...spreadStudyLoad({today,budget:limit,spent,cardCount:daily ? 0 : history.numberRated,exams,pace,
    fillToday:fillToday || Boolean(budgetInfo),maxBudget:budgetInfo ? budgetInfo.maxBudget : Infinity}),pace,undated,deferred};
}

const longestDay = MAX_DAY_GOAL_MINUTES;
const nextFive = n => Math.ceil(n/5)*5;

function goalBasis(exams) {
  return exams.map(e=>[e.id,e.daysLeft,...e.courses].join(" ")).join("|");
}

function heldDayGoal(state, basis, today) {
  return Object.values(state.guided?.sessions || {})
    .filter(run=>run.mode==="tag" && run.goal && run.goalBasis===basis && run.id.slice(0,10)===today)
    .sort((a,b)=>(a.replannedFrom ?? a.startedAt)-(b.replannedFrom ?? b.startedAt))[0];
}

function stage2ReviewFloor(exams, pace) {
  const upcoming = exams.filter(e => e.daysLeft > 0);
  if (!upcoming.length) return 0;
  const openStage2 = sum(upcoming, e => Math.max(0, (e.covered ?? 0) - (e.confirmed ?? 0)));
  if (openStage2 <= 0) return 0;
  return nextFive(Math.min(40, Math.max(20, openStage2 * 5)) * (pace?.all ?? 1));
}

function examDayCapFor(exams) {
  if (!exams.length || !exams.every(e => e.daysLeft === 0)) return null;
  return Math.max(0, ...exams.map(e => e.maxToday ?? 0));
}

// Der Tagesbedarf enthält nur einen kleinen Teil Karten. Voll angerechnet füllte die ganze Kartenliste
// den Kreis zur Hälfte, und bis zur Klausur blieben sechs bis acht Themen liegen.
const CARD_SHARE = 0.2;
const cardLimit = (goal, dailyNeed) => Math.max(15, Math.round(goal - (1 - CARD_SHARE) * dailyNeed));

// Eintägige Karten-Spitzen über die verbleibenden Lerntage bis zur nächsten Klausur glätten,
// solange regulärer Aufgabenbedarf (dailyNeed) besteht.
function smoothedCardMinutes(rawCards, dailyNeed, exams) {
  if (!dailyNeed) return rawCards;
  const baseCap = cardLimit(dailyNeed, dailyNeed);
  if (rawCards <= baseCap) return rawCards;
  const upcomingDays = exams.filter(e => e.daysLeft > 0).map(e => learningDays(e.daysLeft));
  const span = upcomingDays.length ? Math.max(1, Math.min(...upcomingDays)) : 1;
  return baseCap + Math.ceil((rawCards - baseCap) / span);
}

function dailyTaskBudget(state, { today, exams, pace, spent, cardGoal }) {
  const sorted = exams.slice().sort(byDeadline);
  if (!sorted.length) return { budget: 0, maxBudget: 0 };
  const examDayCap = examDayCapFor(sorted);
  if (examDayCap !== null) {
    const capBudget = spent + Math.max(0, Math.floor(examDayCap / (pace?.all || 1)));
    return { budget: capBudget, maxBudget: capBudget };
  }
  const need = dayNeed(sorted, spent, pace?.all ?? 1);
  const dailyNeed = need ? nextFive(need) : null;
  const held = heldDayGoal(state, goalBasis(sorted), today);
  const cardAllowance = ownMinutes(pace, {kind:"cards"}, batch(cardGoal.target));
  const smoothCards = smoothedCardMinutes(cardAllowance, dailyNeed, sorted);
  const floor = stage2ReviewFloor(sorted, pace);
  const maxBudget = Math.max(0, Math.floor((longestDay - cardAllowance) / (pace?.all || 1)));
  const targetDay = held?.goal ?? (dailyNeed ? Math.min(longestDay, Math.max(dailyNeed, nextFive(smoothCards), floor)) : floor || longestDay);
  const hasOpenTasks = sorted.some(e => e.tasks.length > 0) || floor > 0;
  const effectiveCardAllowance = hasOpenTasks ? Math.min(cardAllowance, cardLimit(targetDay, dailyNeed ?? targetDay)) : cardAllowance;
  const taskGoalPace = Math.max(dailyNeed ? Math.round((1 - CARD_SHARE) * dailyNeed) : 0, targetDay - effectiveCardAllowance);
  // Ein kleiner Bedarf darf nicht unter der längsten offenen Aufgabe liegen. Sonst passt sie an
  // keinem Tag hinein, und der Plan bleibt leer, obwohl Stoff offen ist.
  const longestTask = Math.max(0, ...sorted.flatMap(e => e.tasks.map(cost)));
  const budget = Math.min(maxBudget, Math.max(longestTask, Math.round(taskGoalPace / (pace?.all || 1))));
  return { budget, maxBudget };
}

// The one number for today: what it takes per day until the exams, at the learner's
// own pace. Mistakes right before an exam would raise it again in the evening, so the
// first unit of the day keeps it unless exams or subjects change.
function dayGoal(state, plan) {
  const own = ownDay(plan), {exams, pace, dailyNeed, cardGoal, today} = plan;
  const basis = goalBasis(exams);
  const held = heldDayGoal(state, basis, today);
  const examDayCap = examDayCapFor(exams);
  const open = Boolean(dailyNeed || own.minutes);
  const targetCards = ownMinutes(pace, {kind:"cards"}, batch(cardGoal.target));
  const smoothCards = smoothedCardMinutes(targetCards, dailyNeed, exams);
  const floor = examDayCap === null ? stage2ReviewFloor(exams, pace) : 0;
  const full = !exams.length ? 0
    : examDayCap !== null ? (own.goalMinutes > 0 ? Math.min(examDayCap + Math.round((plan.taskSpent ?? 0) * (pace?.all ?? 1)) + ownMinutes(pace, {kind:"cards"}, batch(cardGoal.done)), nextFive(own.goalMinutes)) : 0)
    : dailyNeed ? Math.max(dailyNeed, nextFive(smoothCards), floor)
    : Math.max(floor, own.goalMinutes > 0 ? nextFive(own.goalMinutes) : 0);
  let minutes = held?.goal ?? Math.min(longestDay, full);
  // Solange Aufgaben offen sind, zählen Karten nur bis zu ihrem Anteil. Sind keine mehr offen, zählen sie ganz.
  const taskSpent = plan.taskSpent ?? Math.max(0, plan.spent - (batch(cardGoal.target) - batch(cardGoal.remaining)));
  const nonCardSpent = Math.round(taskSpent * (pace?.all ?? 1));
  const cardsDone = ownMinutes(pace, {kind:"cards"}, batch(cardGoal.done));
  if (examDayCap !== null) {
    const maxTodayGoal = nonCardSpent + cardsDone + examDayCap;
    minutes = Math.min(minutes, maxTodayGoal);
  }
  const limit = plan.taskMinutes > 0 ? cardLimit(minutes, dailyNeed ?? minutes) : Infinity;
  const cardsFull = cardsDone >= limit;
  const spent = Math.min(nonCardSpent + Math.min(cardsDone, limit), minutes);
  return {minutes, spent, left:open ? minutes-spent : 0, done:minutes>0 && (!open || spent>=minutes),
    ...(cardsFull ? {cardLimit:limit} : {}), capped:minutes>=longestDay, basis};
}

// The two allowances are additive. Recalling extra cards can never consume
// the minutes reserved for an application or a new lesson.
export function dailyStudyPlan(state, now = Date.now()) {
  const rawGoal = flashcardDayGoal(state, FLASHCARDS, { now, limit:dailyCardLimit });
  const load = studyLoad(state, { now, daily:true, cardGoal:rawGoal });
  let goal = rawGoal;
  // Nur Karten der unmittelbar bevorstehenden Prüfung begrenzen. Auch bei
  // mehreren Fächern zählt die tatsächliche Zeit der vorherigen Aufgaben.
  const caps = new Map(load.exams.filter(e => e.maxToday != null)
    .flatMap(e => e.courses.map(course => [course, e.maxToday])));
  if (caps.size) {
    const tasks = Math.max(load.minutes, sum(load.todayRows, row => ownMinutes(load.pace, row)));
    const nextIds = [];
    for (const id of rawGoal.nextIds) {
      const cap = caps.get(cardById.get(id)?.courseId);
      const minutes = batch(nextIds.length + 1);
      if (cap != null && tasks + Math.max(minutes, ownMinutes(load.pace, {kind:"cards"}, minutes)) > cap) continue;
      nextIds.push(id);
    }
    if (nextIds.length < rawGoal.nextIds.length || nextIds.length < rawGoal.remaining) {
      const due = nextIds.filter(id => state.flashcards?.[id]?.reps > 0).length;
      const fresh = nextIds.length - due;
      goal = {
        ...rawGoal,
        nextIds,
        remaining: nextIds.length,
        due,
        fresh,
        target: rawGoal.done + nextIds.length,
        limited: true
      };
    }
  }
  const cardRows = [];
  for (let i=0; i<goal.nextIds.length; i+=10) {
    const cardIds = goal.nextIds.slice(i, i+10);
    const courseId = cardById.get(cardIds[0]).courseId;
    const due = cardIds.filter(id => state.flashcards?.[id]?.reps > 0).length;
    cardRows.push({kind:"cards", courseId, cardIds, count:cardIds.length, due,
      title:due===cardIds.length ? "Fällige Karten" : due ? "Fällige und neue Karten" : "Neue Karten",
      mixed:cardIds.some(id=>cardById.get(id).courseId!==courseId), minutes:batch(cardIds.length),
      href:state.flashcardSprint ? "karten" : "karten/tagesplan/"+cardIds.join(",")});
  }
  const todayRows = [...load.todayRows,...cardRows];
  const taskMinutes = load.minutes;
  const minutes = taskMinutes + batch(goal.remaining);
  const coreMinutes = load.coreMinutes + batch(goal.remaining);
  const spent = load.spent + batch(goal.target) - batch(goal.remaining);
  const today = {...load.days[0], rows:todayRows, minutes, cards:goal.remaining, due:goal.due};
  const dailyNeed = load.need ? Math.ceil(load.need/5)*5 : null;
  const plan = {...load, dailyNeed, todayRows, coreTodayRows:load.coreTodayRows, coreMinutes, days:[today,...load.days.slice(1)], cardGoal:goal, taskMinutes, taskSpent:load.spent, spent, minutes,
    goalMinutes:spent+minutes, cards:goal.remaining, due:goal.due};
  return {...plan, dayGoal:dayGoal(state, plan)};
}
