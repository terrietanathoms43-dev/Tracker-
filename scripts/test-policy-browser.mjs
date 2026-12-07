// End-to-end policy smoke test against a disposable local database and the existing test-login flow.
// Requires npm run test:seed and npm run dev. Never run against a shared or production database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { closePool, openBrowser, query, sleep } from "./test-walkthrough/lib.mjs";

const dbUrl = new URL(process.env.DATABASE_URL ?? "");
if (process.env.POLICY_TEST_ISOLATED !== "1" || !["localhost", "127.0.0.1"].includes(dbUrl.hostname) || dbUrl.pathname !== "/policy_ci") throw new Error("This test requires an explicitly isolated local policy_ci database.");
const base = new URL(process.env.TEST_BASE_URL ?? "http://localhost:3015");
if (!["localhost", "127.0.0.1"].includes(base.hostname)) throw new Error("This test requires a local development server.");
const browsers = [];
const tag = randomUUID();
const title = "Policy smoke " + tag;
let policyId;
let taskId;
const check = (condition, message) => { assert.ok(condition, message); console.log("PASS: " + message); };
async function until(read, predicate, message) {
  for (let i = 0; i < 50; i++) {
    const value = await read();
    if (predicate(value)) return value;
    await sleep(300);
  }
  throw new Error(message);
}
const one = async (sql, args = []) => (await query(sql, args))[0];
const readTask = () => one("select policy_checklist from tasks where id=$1", [taskId]);
const child = () => one("select status from tasks where parent_task_id=$1 and workflow_policy_id=$2", [taskId, policyId]);
try {
  const org = await one("select id from organizations where slug='trackwise-demo'");
  const leader = await one("select id from users where email='morgan@trackwise.test'");
  const project = await one("select id from projects where org_id=$1 and status='active' limit 1", [org.id]);
  check(org && leader && project, "Seeded test workspace and project exist");
  taskId = randomUUID();
  await query("insert into tasks (id,org_id,project_id,title,created_by,status,started_at) values ($1,$2,$3,$4,$5,'in_progress',now())", [taskId,org.id,project.id,title,leader.id]);

  const admin = await openBrowser({ role: "admin", width: 1280, height: 900 });
  browsers.push(admin);
  await admin.goto("/projects/" + project.id, 3000);
  check(await admin.waitFor("Manage policies", 30_000), "Project has a compact policy management action");
  check(!(await admin.has("Attach an existing policy")), "Policy form is hidden until requested");
  check(await admin.clickSelector("[data-policy-manage]"), "Open project policy management dialog");
  check(await admin.waitFor("Manage project policies", 15_000), "Project policies use a dialog");
  await admin.goto("/policies", 3000);
  check(await admin.waitFor("Create or attach a policy", 30_000), "Authenticated admin can access policy management");
  check(await admin.clickSelector("[data-policy-manage]"), "Open scoped policy management");
  check(await admin.clickSelector("[data-policy-create] summary"), "Open policy creation");
  check(await admin.type("[data-policy-create] [data-policy-name]", title), "Enter policy name");
  check(await admin.type("[data-policy-create] [data-policy-description]", "Verify deployment"), "Enter optional description");
  check(await admin.type("[data-policy-create] [data-policy-steps]", "Review staging"), "Enter required step");
  check(await admin.clickSelector("[data-policy-create] [data-policy-signoff]"), "Open verification choices");
  check(await admin.click("Check and sign", { exact: true, within: "[data-slot=select-content]" }), "Choose verification");
  check(await admin.clickSelector("[data-policy-create] [data-policy-automatic]"), "Choose manual application");
  check(await admin.click("Create policy", { exact: true }), "Submit new policy");
  const definition = await until(() => one("select * from workflow_policies where org_id=$1 and name=$2", [org.id,title]), Boolean, "Policy was not created");
  policyId = definition.id;
  check(definition.description === "Verify deployment" && definition.signoff === "signed" && definition.templates.length === 1, "Policy description, steps and verification persisted");

  await admin.goto("/tasks/" + taskId, 3000);
  check(await admin.waitFor("Apply additional policies", 30_000), "Existing task offers manual policy application");
  check(await admin.clickSelector("[data-task-policy-apply] summary"), "Open manual policy picker");
  check(await admin.clickSelector('[data-policy-choice="' + policyId + '"]'), "Select created policy");
  check(await admin.click("Apply selected policies", { exact: true }), "Apply selected policy");
  const applied = await until(readTask, (r) => r?.policy_checklist?.some((i) => i.policyId === policyId), "Policy checklist was not materialized");
  const item = applied.policy_checklist.find((i) => i.policyId === policyId);
  check(Boolean(item.generatedSubtaskId), "Policy creates a linked child task");
  check((await child())?.status === "not_started", "Generated child starts incomplete");
  check(await admin.clickSelector('[data-policy-item="' + item.id + '"] [data-policy-check]'), "Tick policy step");
  await until(readTask, (r) => Boolean(r?.policy_checklist?.find((i) => i.id === item.id)?.checkedAt), "Check did not persist");
  check((await child())?.status === "not_started", "Check alone does not finish a signed requirement");
  check(await admin.clickSelector('[data-policy-item="' + item.id + '"] [data-policy-sign]'), "Sign policy step");
  await until(child, (r) => r?.status === "completed", "Signed child was not completed");
  const signed = (await readTask()).policy_checklist.find((i) => i.id === item.id);
  check(Boolean(signed.signedAt && signed.signedBy), "Signature is stored and child completes");

  await admin.goto("/policies", 2500);
  const card = '[data-policy-definition="' + policyId + '"]';
  check(await admin.clickSelector(card + " [data-policy-edit] summary"), "Open existing policy editor");
  check(await admin.type(card + " [data-policy-edit] [data-policy-steps]", "Updated step"), "Edit policy step");
  check(await admin.click("Save definition", { exact: true, within: card }), "Save edited policy");
  await until(() => one("select templates from workflow_policies where id=$1",[policyId]), (r) => r?.templates?.[0]?.label === "Updated step", "Edit did not persist");
  check((await readTask()).policy_checklist.find((i) => i.id === item.id).label === "Review staging", "Existing signed snapshot is preserved");
  check(await admin.click("Retire policy", { exact: true, within: card }), "Retire policy");
  check(await admin.click("Confirm retirement", { exact: true, within: card }), "Confirm retirement");
  await until(() => one("select retired_at from workflow_policies where id=$1",[policyId]), (r) => Boolean(r?.retired_at), "Retirement did not persist");
  check(await admin.clickSelector("[data-show-retired]"), "Show retired policies");
  check(await admin.click("Restore policy", { exact: true, within: card }), "Restore policy");
  await until(() => one("select retired_at from workflow_policies where id=$1",[policyId]), (r) => r?.retired_at === null, "Restoration did not persist");

  const member = await openBrowser({role:"member", width:390,height:844});
  browsers.push(member);
  await member.goto("/policies", 3000);
  check(await member.waitForPath("/home", 20_000), "Member cannot open policy administration");
  const other = await openBrowser({role:"other", width:1280,height:900});
  browsers.push(other);
  await other.goto("/policies", 3000);
  check(await other.waitFor("Create or attach a policy",30_000) && !(await other.has(title)), "Other workspace cannot see the policy");
  console.log("Policy browser smoke test passed.");
} finally {
  for (const browser of browsers) await browser.close();
  await closePool();
}
