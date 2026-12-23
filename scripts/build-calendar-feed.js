const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {createIcs} = require("../calendar-sync.js");

const root = path.resolve(__dirname, "..");
const htmlPath = path.join(root, "index.html");
const source = fs.readFileSync(htmlPath, "utf8");

function findBlockEnd(text, openIndex){
  let depth = 0;
  let quote = "";
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = openIndex; index < text.length; index++){
    const character = text[index];
    const next = text[index + 1];
    if (lineComment){
      if (character === "\n") lineComment = false;
      continue;
    }
    if (blockComment){
      if (character === "*" && next === "/"){
        blockComment = false;
        index++;
      }
      continue;
    }
    if (quote){
      if (escaped){ escaped = false; continue; }
      if (character === "\\"){ escaped = true; continue; }
      if (character === quote) quote = "";
      continue;
    }
    if (character === "/" && next === "/"){
      lineComment = true;
      index++;
      continue;
    }
    if (character === "/" && next === "*"){
      blockComment = true;
      index++;
      continue;
    }
    if (character === "\"" || character === "'" || character === "`"){
      quote = character;
      continue;
    }
    if (character === "{") depth++;
    if (character === "}" && --depth === 0) return index;
  }
  throw new Error("Could not find the end of a roster JavaScript block");
}

function extractObject(sourceText, declaration){
  const declarationIndex = sourceText.indexOf(declaration);
  if (declarationIndex < 0) throw new Error(`Could not find ${declaration}`);
  const openIndex = sourceText.indexOf("{", declarationIndex + declaration.length);
  if (openIndex < 0) throw new Error(`Could not find the object for ${declaration}`);
  return sourceText.slice(openIndex, findBlockEnd(sourceText, openIndex) + 1);
}

function extractFunction(sourceText, signature){
  const functionIndex = sourceText.indexOf(signature);
  if (functionIndex < 0) throw new Error(`Could not find ${signature}`);
  const openIndex = sourceText.indexOf("{", functionIndex + signature.length);
  if (openIndex < 0) throw new Error(`Could not find the body for ${signature}`);
  return sourceText.slice(functionIndex, findBlockEnd(sourceText, openIndex) + 1);
}

const rosterLiteral = extractObject(source, "const ROSTER =");
const schedule = vm.runInNewContext(`(${rosterLiteral})`);
const pairingSource = extractFunction(source, "function createAI537Pairing(date)");
const createPairing = vm.runInNewContext(`(${pairingSource})`);
for (const match of source.matchAll(/SCHEDULE\["([^\"]+)"\]\s*=\s*createAI537Pairing\("([^\"]+)"\)\s*;/g)){
  schedule[match[1]] = createPairing(match[2]);
}

const suspensionSource = extractFunction(source, "function isRosterSuspended(dateStr)");
const fmt = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const isRosterSuspended = vm.runInNewContext(`(${suspensionSource})`, {SCHEDULE:schedule, TODAY:new Date(), fmt});
const calendar = createIcs(schedule, {excludeDate:isRosterSuspended});
if (!calendar) throw new Error("The roster did not produce any calendar events");
const calendarPath = path.join(root, "calendar.ics");
if (fs.existsSync(calendarPath)){
  const previousCalendar = fs.readFileSync(calendarPath, "utf8");
  const withoutTimestamps = value => value.replace(/^DTSTAMP:.*$/gm, "DTSTAMP:");
  if (withoutTimestamps(previousCalendar) === withoutTimestamps(calendar)){
    console.log("Calendar feed already matches the in-app roster");
    process.exit(0);
  }
}
fs.writeFileSync(calendarPath, calendar, "utf8");
console.log("Generated calendar.ics from the in-app roster");
