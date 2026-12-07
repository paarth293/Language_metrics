/**
 * One-off: copy Supabase Storage objects from the old project to the new one,
 * keeping every object's path, so only the project address in stored URLs
 * has to change afterwards.
 *
 *   node scripts/region-migration/copy-storage.mjs            # dry run: lists, copies nothing
 *   node scripts/region-migration/copy-storage.mjs --apply    # copies, then verifies
 *
 * Reads four environment variables, set in your own terminal (never in a file
 * and never pasted anywhere):
 *   OLD_SUPABASE_URL   https://<old-ref>.supabase.co
 *   OLD_SERVICE_KEY    old project's service_role key   (Project Settings -> API)
 *   NEW_SUPABASE_URL   https://<new-ref>.supabase.co
 *   NEW_SERVICE_KEY    new project's service_role key
 *
 * Safe by construction: it only READS from the old project, never deletes
 * anything anywhere, and never overwrites an object that already exists in
 * the new project (upsert is off, so re-running is harmless).
 */
import { createClient } from "@supabase/supabase-js";

const BUCKETS = [
  { name: "lm-uploads", public: true },
  { name: "invoices-private", public: false },
];

const required = ["OLD_SUPABASE_URL", "OLD_SERVICE_KEY", "NEW_SUPABASE_URL", "NEW_SERVICE_KEY"];
const missing = required.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Missing environment variables: ${missing.join(", ")}`);
  process.exit(1);
}
if (process.env.OLD_SUPABASE_URL === process.env.NEW_SUPABASE_URL) {
  console.error("OLD_SUPABASE_URL and NEW_SUPABASE_URL are the same project. Stopping.");
  process.exit(1);
}

const apply = process.argv.includes("--apply");
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const oldProject = createClient(process.env.OLD_SUPABASE_URL, process.env.OLD_SERVICE_KEY, opts);
const newProject = createClient(process.env.NEW_SUPABASE_URL, process.env.NEW_SERVICE_KEY, opts);

/** Every object in a bucket, folders walked recursively. */
async function listAll(client, bucket, prefix = "") {
  const files = [];
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await client.storage
      .from(bucket)
      .list(prefix, { limit: 100, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw new Error(`list ${bucket}/${prefix}: ${error.message}`);
    if (!data || data.length === 0) break;
    for (const item of data) {
      const path = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.id === null) files.push(...(await listAll(client, bucket, path))); // a folder
      else files.push({ path, size: Number(item.metadata?.size ?? 0), type: item.metadata?.mimetype });
    }
    if (data.length < 100) break;
  }
  return files;
}

const mb = (bytes) => (bytes / 1024 / 1024).toFixed(2);
let problems = 0;

for (const bucket of BUCKETS) {
  console.log(`\n== ${bucket.name} (${bucket.public ? "public" : "private"}) ==`);
  const source = await listAll(oldProject, bucket.name);
  const totalBytes = source.reduce((sum, f) => sum + f.size, 0);
  console.log(`old project: ${source.length} files, ${mb(totalBytes)} MB`);

  if (!apply) continue;

  const existing = await newProject.storage.getBucket(bucket.name);
  if (existing.error) {
    const created = await newProject.storage.createBucket(bucket.name, { public: bucket.public });
    if (created.error) throw new Error(`create bucket ${bucket.name}: ${created.error.message}`);
    console.log("created the bucket in the new project");
  } else if (existing.data.public !== bucket.public) {
    console.error(`!! bucket ${bucket.name} exists in the new project but public=${existing.data.public}; fix it in the dashboard`);
    problems++;
  }

  let copied = 0;
  let skipped = 0;
  for (const file of source) {
    const down = await oldProject.storage.from(bucket.name).download(file.path);
    if (down.error) {
      console.error(`!! download failed: ${file.path}: ${down.error.message}`);
      problems++;
      continue;
    }
    const body = Buffer.from(await down.data.arrayBuffer());
    const up = await newProject.storage
      .from(bucket.name)
      .upload(file.path, body, { contentType: file.type, upsert: false });
    if (up.error) {
      if (/already exists|duplicate|409/i.test(up.error.message)) skipped++;
      else {
        console.error(`!! upload failed: ${file.path}: ${up.error.message}`);
        problems++;
      }
      continue;
    }
    copied++;
    if (copied % 25 === 0) console.log(`  copied ${copied}/${source.length}`);
  }
  console.log(`copied ${copied}, already there ${skipped}`);

  // Verify: every old path exists in the new project with the same size.
  const copy = new Map((await listAll(newProject, bucket.name)).map((f) => [f.path, f.size]));
  const absent = source.filter((f) => !copy.has(f.path));
  const different = source.filter((f) => copy.has(f.path) && copy.get(f.path) !== f.size);
  console.log(`verify: ${source.length - absent.length}/${source.length} present, ${different.length} with a different size`);
  for (const f of absent) console.error(`!! missing in new project: ${f.path}`);
  for (const f of different) console.error(`!! size differs: ${f.path}`);
  problems += absent.length + different.length;
}

console.log(
  apply
    ? problems === 0
      ? "\nDONE: every file is in the new project with the same size."
      : `\nFINISHED WITH ${problems} PROBLEM(S): see the lines starting with !!`
    : "\nDry run only. Nothing was copied. Re-run with --apply to copy."
);
process.exit(problems === 0 ? 0 : 1);
