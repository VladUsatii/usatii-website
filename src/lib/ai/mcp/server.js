import { allowsScopedAiOperation } from "@/lib/ai/workspace-scope";
import "server-only";

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { assertPageAccess } from "@/lib/dashboard-acl-guard";
import { runWithDashboardAcl } from "@/lib/dashboard-acl-context";
import { assertAiPageAccess, pagesForAiOperation } from "@/lib/dashboard-acl-ai";
import { buildAiToolContext, buildRegisteredOpenRouterTools, executeAiTool, isAiReadOnlyOperation, validateAiToolCallArguments } from "@/lib/ai/toolRegistry";
import { createAiActionProposal, getAiConversationForUser, getCodexActionReview, getOrCreateCodexReviewConversation } from "@/lib/ai/store";
import { codexProposalTools } from "@/lib/ai/mcp/codex-tools";
import { canUseDashboardOperation, dashboardOperations, listDashboardOperations } from "@/lib/ai/mcp/dashboard-operations";

import { RECORD_SOURCE_POLICY } from "@/lib/ai/record-routing";
import { findRebuilditTools, reviewTool, toolSearch } from "@/lib/ai/mcp/tool-search";

// Put common department reads first for clients that surface only part of the catalog.
const codexEntryTools = [
  "read_workflow_recent_clients",
  "list_timecard_team",
  "search_calendar_events",
  "read_sales_scorecard",
  "list_accounting_insights",
  "list_admin_employees",
];

function reviewUrl(conversationId) {
  return `https://usatii.com/dashboard/?tab=ai&aiActivity=1&aiConversationId=${encodeURIComponent(conversationId)}`;
}

function toolFailure(error, preExecution = false) {
  const issue = error.issues?.[0];
  const codeByStatus = {
    400: "VALIDATION_FAILED", 401: "AUTHENTICATION_REQUIRED", 403: "AI_TOOL_FORBIDDEN",
    404: "RECORD_NOT_FOUND", 409: "CONFLICT", 422: "VALIDATION_FAILED", 429: "RATE_LIMITED",
    503: "SERVICE_UNAVAILABLE",
  };
  const result = {
    error: issue ? [issue.path.join("."), issue.message].filter(Boolean).join(": ") : error.message || "Operation failed.",
    code: error.code || (issue ? "VALIDATION_FAILED" : codeByStatus[error.status]) || "AI_TOOL_FAILED",
    preExecution: preExecution || error.preExecution === true,
    ...(Number.isInteger(error.status) ? { status: error.status } : {}),
  };
  return { isError: true, content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
}

// The actor is supplied by the authenticated host, never by tool arguments.
export function createRebuilditMcpServer({ user, conversationId = null, mode = "assistant", allowedTools = null, codexReviews = false, platformTools = false, workspaceScope = "workspace" }) {
  const dashboardTools = codexReviews || platformTools;
  const server = new Server({ name: "usatii-platform", version: "1.0.0" }, {
    capabilities: { tools: {} },
    ...(codexReviews ? {
      instructions: `${RECORD_SOURCE_POLICY}  Call find_usatii_tools with the full business request when choosing record sources. Use native tool discovery to load the registered operations returned by find_usatii_tools.`,
    } : {}),
  });

  async function currentContext(write = false) {
    const acl = await assertPageAccess(user, "ai", write ? "write" : "view");
    if (conversationId) {
      const conversation = await getAiConversationForUser({ user: acl.user, conversationId });
      if (!conversation || !["owner", "write", "read_write"].includes(conversation.access || "owner")) {
        throw Object.assign(new Error("This conversation is not available for this operation."), { code: "AI_TOOL_FORBIDDEN" });
      }
    }
    const capabilities = acl;
    const toolContext = await runWithDashboardAcl(acl, () => buildAiToolContext({ user: acl.user, capabilities, mode, unifiedRuntime: true }));
    return { acl, user: acl.user, pages: acl.pages, capabilities, toolContext };
  }

  function availableTools(context) {
    const tools = buildRegisteredOpenRouterTools(context.toolContext)
      .filter(({ function: tool }) => !allowedTools || allowedTools.includes(tool.name))
      .map(({ function: tool }) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.parameters,
      ...((allowedTools || platformTools) ? { annotations: { readOnlyHint: isAiReadOnlyOperation(tool.name) } } : {}),
    }));
    if (dashboardTools) {
      const dashboard = listDashboardOperations(context)
        .filter(tool => allowsScopedAiOperation(workspaceScope, tool.name, [dashboardOperations[tool.name].page]));
      const names = new Set(Object.keys(dashboardOperations));
      if (workspaceScope !== "workspace") return [
        ...tools.filter(tool => !names.has(tool.name) && allowsScopedAiOperation(workspaceScope, tool.name, pagesForAiOperation(tool.name))),
        ...dashboard,
      ];
      return [...tools.filter(tool => !names.has(tool.name) && tool.name !== reviewTool.name), reviewTool, ...dashboard];
    }
    return tools;
  }

  function operationResult(result, riskLevel, traceLabel) {
    const structuredContent = platformTools ? { execution: { result, riskLevel, traceLabel } } : { result };
    return { content: [{ type: "text", text: JSON.stringify(result ?? null) }], structuredContent };
  }

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools = availableTools(await currentContext());
    if (codexReviews) {
      const entryTools = codexEntryTools.flatMap(name => tools.filter(tool => tool.name === name));
      return { tools: [toolSearch, ...entryTools, ...tools.filter(tool => !codexEntryTools.includes(tool.name))] };
    }
    return { tools: dashboardTools ? [toolSearch, ...tools] : tools };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args = {} } = request.params;
    const operation = dashboardTools && Object.hasOwn(dashboardOperations, name) ? dashboardOperations[name] : null;
    const searching = dashboardTools && name === toolSearch.name;
    if (workspaceScope !== "workspace" && !searching &&
      !allowsScopedAiOperation(workspaceScope, name, operation ? [operation.page] : pagesForAiOperation(name))) {
      return toolFailure({ message: "This action is outside the selected section.", code: "AI_TOOL_FORBIDDEN" }, true);
    }
    if (!operation && !searching && ((name === reviewTool.name && !dashboardTools) || (allowedTools && !allowedTools.includes(name)))) {
      return toolFailure({ message: "This tool is unavailable through this connection.", code: "AI_TOOL_UNAVAILABLE" }, true);
    }
    let context;
    try {
      context = await currentContext(searching ? false : operation ? Boolean(operation.write) : !isAiReadOnlyOperation(name, args));
    } catch (error) {
      return toolFailure(error, true);
    }
    try {
      if (searching) {
        let result;
        try { result = findRebuilditTools(args, availableTools(context)); }
        catch (error) { return toolFailure(error, true); }
        if (platformTools) result.matches = result.matches.map(({ name, description }) => ({ name, description }));
        return operationResult(result, "READ_ONLY", "Searched USATII tools");
      }
      if (operation) {
        if (!canUseDashboardOperation(operation, context)) {
          throw Object.assign(new Error("Page permissions do not allow this operation."), { code: "AI_TOOL_FORBIDDEN", preExecution: true });
        }
        const parsed = operation.args.safeParse(args);
        if (!parsed.success) return toolFailure(parsed.error, true);
        if (operation.tryDirectRun) {
          const direct=await runWithDashboardAcl(context.acl,()=>operation.tryDirectRun(context,parsed.data));
          if(direct)return operationResult(direct,"MEDIUM_WRITE","Started invoice preview");
        }
        if (operation.review) {
          await runWithDashboardAcl(context.acl, () => operation.authorize(context, parsed.data));
          const actionConversationId = platformTools ? conversationId : await getOrCreateCodexReviewConversation(context.user);
          if (!actionConversationId) return toolFailure({ message: "Open a writable chat before proposing an action.", code: "AI_TOOL_FORBIDDEN" }, true);
          const proposal = await createAiActionProposal({
            user: context.user, conversationId: actionConversationId, actionType: "execute", entityType: `mcp_${operation.page}_action`,
            entityId: name, proposedPayload: { operation: name, input: parsed.data },
            riskLevel: "HIGH_WRITE",
          });
          const result = { proposalId: proposal.id, status: proposal.status, requiresConfirmation: true, reviewUrl: reviewUrl(actionConversationId) };
          return operationResult(platformTools ? { ...result, proposal: { id: proposal.id, status: proposal.status, entityType: proposal.entityType } } : result, "HIGH_WRITE", operation.description);
        }
        const result = await runWithDashboardAcl(context.acl, () => operation.run(context, parsed.data));
        return operationResult(result, operation.write ? "MEDIUM_WRITE" : "READ_ONLY", operation.description);
      }
      if (name === reviewTool.name) {
        if (typeof args.proposalId !== "string" || !args.proposalId.trim() || args.proposalId.length > 160 || Object.keys(args).length !== 1) {
          throw new Error("Supply a single valid proposalId.");
        }
        const review = await getCodexActionReview(context.user, args.proposalId);
        if (!review) throw new Error("Codex action review not found.");
        await assertAiPageAccess(context.user, review.entityType);
        const result = { ...review, reviewUrl: reviewUrl(review.conversationId) };
        return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: platformTools ? { execution: { result, riskLevel: "READ_ONLY", traceLabel: "Checked action review" } } : result };
      }
      const preparingReview = codexReviews && codexProposalTools.includes(name);
      let actionConversationId = conversationId;
      if (preparingReview) {
        validateAiToolCallArguments(context.toolContext, name, args);
        actionConversationId = await getOrCreateCodexReviewConversation(context.user);
      }
      const execution = await runWithDashboardAcl(context.acl, () => executeAiTool({
        user: context.user, toolContext: context.toolContext, conversationId: actionConversationId, name, args,
      }));
      if (preparingReview && execution.result?.proposal?.id) {
        execution.result = { ...execution.result, reviewUrl: reviewUrl(actionConversationId) };
      }
      return { content: [{ type: "text", text: JSON.stringify(execution.result ?? null) }], structuredContent: { execution } };
    } catch (error) {
      return toolFailure(error);
    }
  });
  return server;
}
