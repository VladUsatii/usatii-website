export const installsBoardId = "";

export function invoiceWorkflowDefinition() {
  return {
    schemaVersion: 1,
    trigger: { type: "manual" },
    inputSchema: {
      type: "object",
      properties: { itemId: { type: "string", minLength: 1 } },
      required: ["itemId"],
    },
    nodes: [
      {
        id: "start",
        type: "trigger",
        name: "Select Monday Installs item",
        config: {},
      },
      {
        id: "invoice",
        type: "native",
        name: "Reconcile signed scope and generate invoice PDF",
        config: {
          action: "monday_invoice_preview",
          itemId: { $ref: "input.itemId" },
        },
      },
    ],
    edges: [{ source: "start", target: "invoice", route: "success" }],
    layout: { start: { x: 60, y: 80 }, invoice: { x: 390, y: 80 } },
    annotations: [
      {
        id: "workflow-source",
        kind: "note",
        color: "sand",
        x: 60,
        y: 320,
        text: "Work Flow source · disconnected. Reserved for a future source adapter.",
      },
    ],
    returnValue: { $ref: "steps.invoice" },
  };
}
