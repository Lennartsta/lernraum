// One adapter supplies the planning, evidence and review modules.
import data from "./course.json" with { type: "json" };
import { validate } from "./validate.js";
export const warnings = validate(data);
export const room = data;
export const courses = data.courses;
export const lessons = courses.flatMap(c => c.lessons.map((l, order) =>
  ({ ...l, courseId:c.id, skillId:l.id, order, minutes:l.minutes ?? 3 })));
export const SKILL_GRAPH = lessons.map(l => ({
  id:l.id, courseId:l.courseId, order:l.order, title:l.title, name:l.title,
  examWeight:l.weight ?? 2, prereqs:l.requires ?? [],
  productionFamilies:new Set(l.tasks.filter(t=>!t.exam && t.fields.some(f=>["number","text"].includes(f.type))).map(t=>t.family ?? t.id)).size
}));
export const topics = SKILL_GRAPH.map(s=>({...s,area:s.courseId}));
const flatten = key => lessons.flatMap(l => l[key].map(t=>({
  ...t, lessonId:l.id, skillId:l.id, topic:l.id, courseId:l.courseId
})));
export const FLASHCARDS = flatten("cards");
export const cardById = new Map(FLASHCARDS.map(c=>[c.id,c]));
export const frozenCard = id=>cardById.get(id);
const all = flatten("tasks");
export const tasks = all.filter(t=>!t.exam);
export const exams = all.filter(t=>t.exam);
export const protectedCase = id=>exams.some(t=>t.id===id);
export const EXAMS = courses.map(c=>({id:c.id,courses:[c.id],title:c.title}));
export const FALLBACK_COURSE_ID = courses[0]?.id ?? "";
const steps = new Map();
export const LESSON_INDEX = { lessonOf:new Map(), lessons:new Map() };
export const LEARNING_PATHS = lessons.map(l=>{
  steps.set(l.id,{kind:"basics",id:l.id,title:l.title,minutes:l.minutes});
  const practice = tasks.filter(t=>t.lessonId===l.id).map(t=>{
    LESSON_INDEX.lessonOf.set(t.id,l.id);
    steps.set(t.id,{kind:"quick",id:t.id,title:t.title,minutes:Math.min(8,2+t.fields.length)});
    return {id:t.id,tier:1,mc:t.fields.every(f=>["choice","multi"].includes(f.type))};
  });
  const cards = FLASHCARDS.filter(c=>c.lessonId===l.id);
  for (const c of cards) LESSON_INDEX.lessonOf.set(c.id,l.id);
  LESSON_INDEX.lessons.set(l.id,{practice,cards,scenes:[]});
  const ids = practice.map(t=>t.id), allCards = cards.map(c=>c.id);
  return {id:l.id, title:l.title, courseId:l.courseId, skillId:l.id, order:l.order,
    prerequisites:l.requires ?? [],practice:ids.slice(0,2),pool:ids.slice(2),cards:allCards.slice(0,2),allCards};
});
export const learningPathById = new Map(LEARNING_PATHS.map(l=>[l.id,l]));
export const getLearningStep = (path,id)=>steps.get(id);

// Optional registries for custom formats. They are empty in the JSON starter.
export const MINUS_POINTS_COURSES=[], WRITING_COURSES=[], scopeNotes=[], FREITEXT_TRANSFER=[];
export const errors={}, DIAGNOSTIC_CODES={}, drills={}, goalReapplication={}, formatNames={};
export const DEFAULT_CHARACTER_ID="default", isValidCharacterId=id=>id===DEFAULT_CHARACTER_ID;
export const PRAXISFAELLE=[], praxisVarianten=item=>item.variants ?? [];
export const RICH_TASKS=[], getRichTask=id=>RICH_TASKS.find(t=>t.id===id);
export const formulaDrills=new Map(), getFormulaExplainerForCard=card=>card.explanation;
export const generators=[], getGenerator=id=>generators.find(g=>g.id===id);
export const blocks={}, getLearningBlock=(path,id)=>blocks[path]?.find(b=>b.id===id);
export const goals=[], goalById=id=>goals.find(g=>g.id===id), goalForLesson=id=>goals.find(g=>g.lessonId===id);
export const examWarmups=()=>[];
