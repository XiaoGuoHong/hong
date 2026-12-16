import fs from 'node:fs';
import path from 'node:path';
import { summarizeSample } from './metrics.mjs';

const files = process.argv.slice(2);
for (const file of files) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!data.samples) continue;
  let updated = 0;
  for (const sample of data.samples) {
    if (!sample.raw) continue;
    sample.summary = summarizeSample(sample);
    updated++;
  }
  fs.writeFileSync(file, JSON.stringify(data, null, 1));
  console.log('resummarized', file, updated);
}
