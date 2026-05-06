/**
 * Quick check: temporal history + visibility for a workflow ID.
 * Usage: npx tsx script/smoke-temporal-workflow.ts <workflowId>
 */
import "dotenv/config";
import { Connection } from "@temporalio/client";

const wf = process.argv[2] ?? "";
const address = process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233";
const ns = process.env.TEMPORAL_NAMESPACE ?? "default";

async function main() {
  if (!wf.trim()) {
    console.error("Usage: tsx script/smoke-temporal-workflow.ts <workflowId>");
    process.exit(1);
  }
  console.log(`Connecting ${address} namespace=${ns} workflowId=${wf}`);
  const c = await Connection.connect({ address });
  try {
    const hist = await c.workflowService.getWorkflowExecutionHistory({
      namespace: ns,
      execution: { workflowId: wf },
      waitNewEvent: false,
      historyEventFilterType: 0,
      skipArchival: true,
    } as never);
    console.log("getWorkflowExecutionHistory: OK, events=", hist.history?.events?.length ?? 0);
  } catch (e: unknown) {
    console.log("getWorkflowExecutionHistory:", (e as Error)?.message ?? String(e));
  }
  try {
    const esc = wf.replace(/'/g, "\\'");
    const list = await c.workflowService.listWorkflowExecutions({
      namespace: ns,
      pageSize: 5,
      query: `WorkflowId = '${esc}'`,
    } as never);
    const n = list.executions?.length ?? 0;
    console.log("listWorkflowExecutions (visibility): matches=", n);
    if (n > 0) {
      const ex = list.executions![0]!.execution!;
      console.log("  runId:", ex.runId?.slice?.(0, 24));
    }
  } catch (e: unknown) {
    console.log("listWorkflowExecutions:", (e as Error)?.message ?? String(e));
  }
  await c.close();
}

void main();
