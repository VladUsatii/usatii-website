import { mapMobileAttachment, mapMobileAttachments } from "@/lib/mobile/attachments";

export function mapMobileInventorySource(source) {
  if (!source || typeof source !== "object") return null;
  const data = source.data && typeof source.data === "object" ? source.data : {};
  return {
    system: String(source.system || "").trim(),
    sourceId: source.sourceId ? String(source.sourceId) : null,
    parentSourceId: source.parentSourceId ? String(source.parentSourceId) : null,
    boardId: source.boardId ? String(source.boardId) : null,
    lastSyncedAt: source.lastSyncedAt || null,
    data: {
      board: data.board && typeof data.board === "object" ? { name: String(data.board.name || "").trim() || null } : null,
      group: data.group && typeof data.group === "object" ? { title: String(data.group.title || "").trim() || null } : null,
      url: /^https?:\/\//i.test(String(data.url || "")) ? String(data.url) : null,
      fields: (Array.isArray(data.fields) ? data.fields : []).map((field) => ({
        key: String(field?.key || "").trim() || null,
        title: String(field?.title || "").trim() || null,
        text: String(field?.text || "").trim() || null,
      })).filter((field) => field.key || field.title),
    },
  };
}

export function formatProjectTitle(project) {
  const poNumber = String(project?.poNumber || "").trim();
  const lastName = String(project?.homeownerLastName || "").trim();
  if (poNumber && lastName) return `${poNumber} · ${lastName}`;
  return poNumber || lastName || String(project?.projectCode || project?.id || "Project");
}

function normalizeSourceFieldKey(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function getProjectSourceData(project) {
  return project?.source?.data && typeof project.source.data === "object"
    ? project.source.data
    : project?.sourceData && typeof project.sourceData === "object"
      ? project.sourceData
      : {};
}

function getSourceFieldValue(sourceData, keys = []) {
  const fields = Array.isArray(sourceData?.fields) ? sourceData.fields : [];
  const normalizedKeys = new Set(keys.map(normalizeSourceFieldKey));
  const match = fields.find((field) => {
    const key = normalizeSourceFieldKey(field?.key || field?.title || field?.column?.title);
    return normalizedKeys.has(key) && String(field?.text || "").trim();
  });
  return String(match?.text || "").trim();
}

export function getMobileInventoryBoardName(project) {
  const sourceData = getProjectSourceData(project);
  return String(sourceData?.group?.title || project?.boardName || sourceData?.board?.name || "").trim() || null;
}

export function getMobileInventoryStageName(project) {
  const sourceData = getProjectSourceData(project);
  return (
    getSourceFieldValue(sourceData, ["jobstatus", "job status", "status"]) ||
    String(project?.stageName || "").trim() ||
    null
  );
}

export function mapMobileJobSummary(project) {
  const stageName = getMobileInventoryStageName(project);
  return {
    id: String(project?.id || ""),
    title: formatProjectTitle(project),
    status: project?.counts?.hasIncompleteMaterials ? "Needs attention" : "Active",
    boardName: getMobileInventoryBoardName(project),
    stageName,
    address: null,
    updatedAt: project?.lastActivityAt || project?.updatedAt || project?.createdAt || null,
  };
}

export function mapMobileJobDetail(detail, { relatedTasks = [] } = {}) {
  const project = detail?.project || detail;
  const files = (detail?.activity || []).flatMap((event) => mapMobileAttachments(event?.attachments, { id: `inventory-event-${event?.id || "unknown"}` }));
  const stageName = getMobileInventoryStageName(project);
  return {
    id: String(project?.id || ""),
    title: formatProjectTitle(project),
    status: project?.counts?.hasIncompleteMaterials ? "Needs attention" : "Active",
    boardName: getMobileInventoryBoardName(project),
    stageName,
    address: null,
    notes: project?.notes || null,
    source: mapMobileInventorySource(project?.source),
    counts: project?.counts || {},
    relatedTasks,
    items: (detail?.items || []).map((item) => ({
      id: String(item?.id || ""),
      projectId: item?.projectId ? String(item.projectId) : null,
      sku: item?.sku || null,
      itemName: item?.itemName || "",
      quantity: Number(item?.quantity || 0),
      category: item?.category || null,
      supplierName: item?.supplierName || null,
      manufacturerName: item?.manufacturerName || null,
      notes: item?.notes || null,
      currentStatus: item?.currentStatus || null,
      barcodeValue: item?.barcodeValue || null,
      sourceSystem: item?.source?.system || item?.sourceSystem || null,
      sourceId: item?.source?.sourceId || item?.sourceId || null,
      createdAt: item?.createdAt || null,
      updatedAt: item?.updatedAt || null,
      source: mapMobileInventorySource(item?.source),
    })),
    activity: (detail?.activity || []).map((event) => ({
      id: String(event?.id || ""),
      projectId: event?.projectId ? String(event.projectId) : null,
      itemId: event?.itemId ? String(event.itemId) : null,
      eventType: event?.eventType || null,
      activityLabel: event?.activityLabel || null,
      statusBefore: event?.statusBefore || null,
      statusAfter: event?.statusAfter || null,
      notes: event?.notes || null,
      attachments: mapMobileAttachments(event?.attachments, { id: `inventory-event-${event?.id || "unknown"}` }),
      actorName: event?.actorName || null,
      createdAt: event?.createdAt || null,
      projectName: event?.projectName || event?.projectCode || null,
      itemName: event?.itemName || null,
    })),
    files,
  };
}

export function getWorkflowStatus(row, board) {
  const groupingKey = String(board?.groupingColumnKey || "status");
  return String(row?.cells?.[groupingKey] || "open");
}

export function getWorkflowTitle(row) {
  const cells = row?.cells || {};
  return (
    String(cells.title || "").trim() ||
    String(cells.name || "").trim() ||
    String(cells.task || "").trim() ||
    String(cells.project || "").trim() ||
    `Task ${String(row?.id || "").trim()}`
  );
}

function workflowColumns(board) {
  return Array.isArray(board?.columns) ? board.columns : [];
}

function workflowGroupingColumn(board) {
  const groupingKey = String(board?.groupingColumnKey || "status");
  return workflowColumns(board).find((column) => column.columnKey === groupingKey) || null;
}

function workflowStatusOptions(board) {
  const groupingColumn = workflowGroupingColumn(board);
  const options = Array.isArray(groupingColumn?.config?.options) ? groupingColumn.config.options : [];
  return options
    .map((option) => ({
      value: String(option?.value || "").trim(),
      color: String(option?.color || "").trim(),
    }))
    .filter((option) => option.value);
}

export function mapMobileWorkflowColumn(column) {
  return {
    id: String(column?.id || ""),
    key: String(column?.columnKey || ""),
    label: String(column?.label || ""),
    type: String(column?.type || "text"),
    position: Number(column?.position || 0),
    config: column?.config && typeof column.config === "object" ? column.config : {},
    isEditable: Boolean(column?.isEditable),
  };
}

function extractWorkflowAssignees(row, board) {
  const cells = row?.cells || {};
  return workflowColumns(board)
    .filter((column) => column.type === "people")
    .flatMap((column) => {
      const value = cells[column.columnKey];
      if (Array.isArray(value)) return value;
      if (typeof value === "string" && value.trim()) return [value.trim()];
      return [];
    })
    .map((value) => String(value || "").trim())
    .filter(Boolean);
}

function extractWorkflowDueDates(row, board) {
  const cells = row?.cells || {};
  return workflowColumns(board)
    .filter((column) => column.type === "date" || column.type === "timeline")
    .map((column) => ({
      key: column.columnKey,
      label: column.label,
      value: cells[column.columnKey] || null,
    }))
    .filter((item) => item.value);
}

function extractWorkflowAttachments(row, board) {
  const cells = row?.cells || {};
  return workflowColumns(board)
    .filter((column) => column.type === "files")
    .flatMap((column) => {
      const files = Array.isArray(cells[column.columnKey]) ? cells[column.columnKey] : [];
      return files.map((file, index) => mapMobileAttachment(file, {
        id: `${row?.id || "row"}-${column.columnKey}-${index}`,
        columnKey: column.columnKey,
        columnLabel: column.label,
      }));
    });
}

function workflowRowActivity(row) {
  return [
    row?.createdAt
      ? {
          type: "created",
          label: "Created",
          actorUserId: row?.createdByUserId || null,
          createdAt: row.createdAt,
        }
      : null,
    row?.updatedAt
      ? {
          type: "updated",
          label: "Updated",
          actorUserId: row?.updatedByUserId || null,
          createdAt: row.updatedAt,
        }
      : null,
  ].filter(Boolean);
}

function workflowAllowedTransitions(row, board) {
  const current = getWorkflowStatus(row, board);
  return workflowStatusOptions(board)
    .filter((option) => option.value !== current)
    .map((option) => ({
      status: option.value,
      label: option.value,
      color: option.color,
    }));
}

export function mapMobileTaskSummary(row, board) {
  const cells = row?.cells || {};
  const status = getWorkflowStatus(row, board);
  return {
    id: String(row?.id || ""),
    boardId: row?.boardId ? String(row.boardId) : null,
    position: Number(row?.position || 0),
    title: getWorkflowTitle(row),
    status,
    groupKey: status,
    groupLabel: status,
    dueDate: cells.dueDate || cells.due || null,
    dueDates: extractWorkflowDueDates(row, board),
    assignees: extractWorkflowAssignees(row, board),
    attachments: extractWorkflowAttachments(row, board),
    cells,
    allowedTransitions: workflowAllowedTransitions(row, board),
    createdAt: row?.createdAt || null,
    updatedAt: row?.updatedAt || null,
  };
}

export function mapMobileTaskDetail(row, board) {
  const cells = row?.cells || {};
  return {
    ...mapMobileTaskSummary(row, board),
    notes: cells.notes || cells.description || null,
    columns: workflowColumns(board).map(mapMobileWorkflowColumn),
    rowActivity: workflowRowActivity(row),
  };
}

export function mapMobileNotification(item) {
  const eventType = String(item?.eventType || "account_update").trim().toLowerCase();
  const category = mapMobileNotificationCategory(eventType);
  return {
    id: String(item?.id || ""),
    title: eventType === "automation_notification" ? item.fieldDiff?.title || "Automation complete" : eventType === "permit_correspondence" && item.fieldDiff?.category
      ? `Permits · ${item.fieldDiff.category}` : notificationTitle(eventType, category),
    body: String(item?.summary || ""),
    category,
    sourceType: eventType,
    ...(eventType === "permit_correspondence" ? {
      links: [
        ...(item.fieldDiff?.primaryLink ? [item.fieldDiff.primaryLink] : []),
        ...(item.fieldDiff?.links || []).filter(link => link.url !== item.fieldDiff?.primaryLink?.url),
        ...(item.fieldDiff?.gmailUrl ? [{ label: "Open original email in Gmail", url: item.fieldDiff.gmailUrl }] : []),
      ],
    } : {}),
    ...(eventType === "automation_notification" ? {links:[{label:item.fieldDiff?.title || "Open result",url:item.fieldDiff?.url}]} : {}),
    isRead: Boolean(item?.seenAt),
    readAt: item?.seenAt || null,
    deepLink: notificationDeepLink(category, item),
    createdAt: item?.createdAt || null,
  };
}

function mapMobileNotificationCategory(eventType) {
  if (eventType.includes("measure")) return "measure";
  if (eventType.includes("inventory")) return "inventory";
  if (eventType.includes("workflow") || eventType.includes("task")) return "workflow";
  if (eventType.includes("live_chat") || eventType.includes("chat")) return "liveChat";
  if (eventType.includes("lead") || eventType.includes("inquiry") || eventType.includes("contact_request")) return "leads";
  if (eventType.includes("appointment")) return "appointments";
  if (eventType.includes("ai_response") || eventType.includes("assistant_response") || eventType.includes("sales_expert_response")) return "ai";
  if (eventType.includes("library")) return "library";
  if (eventType.includes("communication") || eventType.includes("call") || eventType.includes("message")) return "communications";
  if (eventType.includes("learning") || eventType.includes("lms") || eventType.includes("academy")) return "learning";
  if (eventType.includes("admin") || eventType.includes("permission") || eventType.includes("reentry")) return "admin";
  return "account";
}

function notificationTitle(eventType, category) {
  if (eventType === "permit_correspondence") return "Permit correspondence";
  if (eventType === "library_file_signed") return "Library file signed";
  if (eventType === "workflow_assignment") return "You were assigned a Work Flow item";
  if (eventType === "workflow_mention") return "You were mentioned in Work Flow";
  if (/^(employee|installer)_clock_(in|out)$/.test(eventType)) return "Clock activity";
  if (category === "measure") return "Measure update";
  if (eventType === "customer_assigned") return "New customer assignment";
  if (category === "inventory") return "Inventory update";
  if (category === "workflow") return "Workflow update";
  if (category === "communications") return "Communications update";
  if (category === "liveChat") return "Live chat update";
  if (category === "leads") return "New lead";
  if (category === "appointments") return "Appointment reminder";
  if (category === "learning") return "Academy update";
  if (category === "ai") return "USATII AI replied";
  if (category === "library") return "New Library file";
  if (category === "admin") return "Admin update";
  return eventType === "auth" ? "Account security update" : "Account update";
}

function notificationDeepLink(category, item = {}) {
  const diff = item?.fieldDiff || item?.field_diff || {};
  if (item?.eventType === "automation_notification" && diff.url === "/account/card-receipts/?scope=all") return {route:"usatii://tab/notifications?view=missingReceipts",targetTab:"notifications"};
  if (item?.eventType === "automation_notification" && diff.targetTab === "customers" && /^\d+$/.test(String(diff.customerId))) {
    return { route: `usatii://tab/customers?customerId=${encodeURIComponent(String(diff.customerId))}`, targetTab: "customers" };
  }
  if (item?.eventType === "automation_notification") return {route:diff.url,targetTab:"notifications"};
  if (item?.eventType === "permit_correspondence") return { route: "usatii://tab/notifications", targetTab: "notifications" };
  if(item?.eventType==='installer_dispatch'||item?.eventType==='installer_job_update')return {route:`usatii://tab/installerScheduling${diff.dispatchId?`?dispatchId=${encodeURIComponent(diff.dispatchId)}`:''}`,targetTab:'installerScheduling',dispatchId:diff.dispatchId||null};
  if (/^(employee|installer)_clock_(in|out)$/.test(item?.eventType || "")) {
    const targetTab = item.eventType.startsWith("installer_") ? "installerScheduling" : "time";
    return { route: `usatii://tab/${targetTab}`, targetTab };
  }
  if (["workflow_mention","workflow_assignment"].includes(item?.eventType)) {
    const query = new URLSearchParams();
    if (diff.rowId) query.set("rowId", diff.rowId);
    if (diff.boardId) query.set("boardId", diff.boardId);
    if (diff.threadId) query.set("threadId", diff.threadId);
    if (diff.updateId) query.set("updateId", diff.updateId);
    return { route: `usatii://tab/tasks${query.size ? `?${query}` : ""}`, targetTab: "tasks" };
  }
  const measurementId = String(diff.measurementId || "").trim();
  if (category === "measure" && measurementId) {
    return {
      route: `usatii://measure?measurementId=${encodeURIComponent(measurementId)}`,
      targetTab: "measure",
    };
  }
  const tabByCategory = {
    account: "profile",
    inventory: "jobs",
    workflow: "tasks",
    communications: "communications",
    liveChat: "liveChat",
    leads: "scheduling",
    appointments: "scheduling",
    learning: "academy",
    ai: "ai",
    library: "library",
    admin: "profile",
    measure: "measure",
  };
  const queryByCategory = {
    inventory: ["projectId", diff.projectId || diff.jobId],
    workflow: ["rowId", diff.rowId || diff.taskId],
    communications: [diff.threadId ? "threadId" : "contactId", diff.threadId || diff.contactId],
    liveChat: ["conversationId", diff.conversationId],
    leads: ["leadId", diff.inquiryId],
    appointments: [diff.customerId ? "customerId" : "appointmentId", diff.customerId || diff.appointmentId],
    learning: ["assignmentId", diff.assignmentId],
    ai: ["conversationId", diff.conversationId],
    library: ["fileId", diff.fileId],
  };
  if (eventTypeForNotification(item) === "customer_assigned" && diff.customerId) {
    return {
      route: `usatii://tab/customers?customerId=${encodeURIComponent(String(diff.customerId))}`,
      targetTab: "customers",
    };
  }
  const target = category === "appointments" && diff.customerId ? "customers" : (tabByCategory[category] || "notifications");
  const [queryKey, queryValue] = queryByCategory[category] || [];
  const route = queryKey && queryValue
    ? `usatii://tab/${target}?${queryKey}=${encodeURIComponent(String(queryValue))}`
    : `usatii://tab/${target}`;
  return {
    route,
    targetTab: target,
  };
}

function eventTypeForNotification(item = {}) {
  return String(item?.eventType || item?.event_type || "").trim().toLowerCase();
}
