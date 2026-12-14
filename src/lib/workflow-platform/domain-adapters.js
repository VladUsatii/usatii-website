const adapter = (definition) => Object.freeze({ defaultFreshnessSeconds: 300, sensitiveFields: [], ...definition, fields: Object.freeze(definition.fields), commands: Object.freeze(definition.commands || []) });

export const WORK_FLOW_DOMAIN_ADAPTERS = Object.freeze({
  customer: adapter({ label: "Customers", sourceTables: ["customers", "customer_entries", "customer_labels", "customer_uploads"], identityField: "id", fields: { name: "text", email: "email", phone: "phone", address: "text", status: "status", completedAt: "datetime", completionUrl: "url", labels: "tag_refs", updatedAt: "datetime" }, commands: ["add_note", "add_label", "remove_label"], sensitiveFields: ["email", "phone", "address"] }),
  customer_document: adapter({ label: "CRM documents", sourceTables: ["customer_entries", "customers"], identityField: "id", fields: { title: "text", customerRef: "domain_ref", kind: "text", mimeType: "text", updatedAt: "datetime" }, commands: [] }),
  appointment: adapter({ label: "Calendar", sourceTables: ["appointments", "appointment_rsvps", "appointment_change_requests", "calendar_event_links"], identityField: "id", fields: { title: "text", startAt: "datetime", endAt: "datetime", status: "status", attendeeRefs: "person_refs", customerRef: "domain_ref", syncHealth: "status" }, commands: ["request_change", "set_rsvp", "add_private_note"] }),
  task: adapter({ label: "Tasks", sourceTables: ["tasks"], identityField: "id", fields: { title: "text", status: "status", dueAt: "datetime", assigneeRef: "person_refs", priority: "status", sourceRef: "domain_ref" }, commands: ["set_status", "assign", "reschedule"] }),
  inventory_item: adapter({ label: "Inventory", sourceTables: ["inventory_items", "inventory_projects", "inventory_item_events", "inventory_files"], identityField: "id", fields: { name: "text", sku: "text", quantity: "decimal", location: "text", projectRef: "domain_ref", condition: "status", lastEventAt: "datetime" }, commands: ["adjust_quantity", "move", "record_event"] }),
  inventory_project: adapter({ label: "Inventory projects", sourceTables: ["inventory_projects", "inventory_items"], identityField: "id", fields: { displayName: "text", projectCode: "text", poNumber: "text", projectType: "text", itemCount: "integer", updatedAt: "datetime" }, commands: [] }),
  communication_thread: adapter({ label: "Communications", sourceTables: ["communication_threads", "communication_messages", "communication_contacts", "communication_notes"], identityField: "id", fields: { subject: "text", contactRef: "domain_ref", inboxRef: "domain_ref", channel: "status", unreadCount: "integer", lastMessageAt: "datetime" }, commands: ["send_message", "assign", "add_note"], sensitiveFields: ["contactRef"] }),
  sales_recording: adapter({ label: "Sales recordings", sourceTables: ["sales_recordings", "sales_recording_analysis", "sales_comments", "sales_playlists"], identityField: "id", fields: { title: "text", repRef: "person_refs", duration: "duration", processingState: "status", score: "decimal", recordedAt: "datetime", recordingAsset: "asset_refs" }, commands: ["request_analysis", "add_comment", "add_to_playlist"], sensitiveFields: ["recordingAsset"] }),
  measurement: adapter({ label: "Measure", sourceTables: ["measurements", "measurement_items", "measurement_assets", "measurement_events", "geometry_versions", "takeoffs"], identityField: "id", fields: { name: "text", customerRef: "domain_ref", jobRef: "domain_ref", state: "status", assigneeRef: "person_refs", evidenceCompleteness: "percent", reviewIssues: "integer", takeoffTotal: "decimal" }, commands: ["assign", "submit_review", "request_correction", "handoff_estimate"] }),
  estimate: adapter({ label: "Estimates", sourceTables: ["customer_entries", "estimate_settings", "estimate_catalog_items"], identityField: "id", fields: { number: "text", customerRef: "domain_ref", status: "status", total: "money", validUntil: "date", ownerRef: "person_refs", updatedAt: "datetime" }, commands: ["recalculate", "change_status", "generate_pdf"] }),
  proposal: adapter({ label: "Proposals", sourceTables: ["customer_entries", "proposal_signatures"], identityField: "id", fields: { title: "text", customerRef: "domain_ref", status: "status", total: "money", sentAt: "datetime", signedAt: "datetime", documentRef: "document_ref" }, commands: ["send", "void", "request_signature"] }),
  learning_assignment: adapter({ label: "Learning", sourceTables: ["lms_assignments", "lms_courses", "lms_attempts", "lms_progress"], identityField: "id", fields: { course: "text", learnerRef: "person_refs", status: "status", progress: "percent", dueAt: "datetime", score: "percent" }, commands: ["assign", "restart", "set_due_date"] }),
  installer_job: adapter({ label: "Installers", sourceTables: ["installers", "installer_jobs", "installer_job_events", "installer_receipts"], identityField: "id", fields: { title: "text", installerRef: "domain_ref", status: "status", scheduledAt: "datetime", customerRef: "domain_ref", receiptCount: "integer" }, commands: ["assign", "set_status", "request_receipt"] }),
  accounting_entity: adapter({ label: "Accounting", sourceTables: ["qbo_entities", "qbo_transactions", "qbo_transaction_lines", "qbo_sync_runs", "qbo_approvals", "qbo_exceptions"], identityField: "id", defaultFreshnessSeconds: 900, fields: { entityType: "status", displayName: "text", amount: "money", transactionDate: "date", syncAge: "duration", exceptionState: "status", approvalState: "status", sourceUpdatedAt: "datetime" }, commands: ["request_sync", "submit_approval", "resolve_exception"], sensitiveFields: ["amount"] }),
  bid_case: adapter({ label: "BidOps", sourceTables: ["bid_cases", "bid_case_events", "bid_candidates", "bid_reviewer_requests"], identityField: "id", fields: { title: "text", agency: "text", dueAt: "datetime", status: "status", reviewerRefs: "person_refs", estimateRef: "domain_ref", risk: "status" }, commands: ["assign_reviewer", "request_review", "run_analysis", "handoff_estimate"] }),
  inquiry: adapter({ label: "Inquiries", sourceTables: ["inquiries", "quote_requests", "app_leads"], identityField: "id", fields: { name: "text", email: "email", phone: "phone", source: "status", status: "status", ownerRef: "person_refs", receivedAt: "datetime", customerRef: "domain_ref" }, commands: ["assign", "set_status", "convert_customer"], sensitiveFields: ["email", "phone"] }),
});

export const WORK_FLOW_DOMAIN_PAGE = Object.freeze({
  customer: "customers", customer_document: "customers", appointment: "appointments-calendar", task: "workflow", inventory_item: "inventory", inventory_project: "inventory",
  communication_thread: "communications", sales_recording: "sales", measurement: "measure", estimate: "customers",
  proposal: "customers", learning_assignment: "learning", installer_job: "installers", accounting_entity: "accounting",
  bid_case: "bidops", inquiry: "scheduling",
});

export function getWorkFlowDomainAdapter(domainType) { return WORK_FLOW_DOMAIN_ADAPTERS[String(domainType || "")] || null; }

export function validateWorkFlowDomainBinding({ domainType, fieldId, writeMode = "read_only", writeCommand = null } = {}) {
  const definition = getWorkFlowDomainAdapter(domainType);
  if (!definition) throw Object.assign(new Error("Unknown USATII domain adapter."), { code: "VALIDATION_FAILED", status: 400 });
  const valueType = definition.fields[fieldId];
  if (!valueType) throw Object.assign(new Error("Domain field is not exposed by this adapter."), { code: "VALIDATION_FAILED", status: 400 });
  if (writeMode === "command" && !definition.commands.includes(writeCommand)) throw Object.assign(new Error("Domain command is not allowed by this adapter."), { code: "VALIDATION_FAILED", status: 400 });
  if (writeMode === "read_only" && writeCommand) throw Object.assign(new Error("Read-only bindings cannot specify a write command."), { code: "VALIDATION_FAILED", status: 400 });
  return { domainType, fieldId, valueType, writeMode, writeCommand: writeMode === "command" ? writeCommand : null, defaultFreshnessSeconds: definition.defaultFreshnessSeconds, sensitive: definition.sensitiveFields.includes(fieldId) };
}

export function listWorkFlowDomainAdapterContracts() {
  return Object.entries(WORK_FLOW_DOMAIN_ADAPTERS).filter(([domainType]) => domainType !== "measurement").map(([domainType, definition]) => ({ domainType, label: definition.label, pageId: WORK_FLOW_DOMAIN_PAGE[domainType], identityField: definition.identityField, fields: definition.fields, commands: definition.commands, sensitiveFields: definition.sensitiveFields, defaultFreshnessSeconds: definition.defaultFreshnessSeconds }));
}

export function listAuthorizedWorkFlowDomainAdapterContracts(capabilities, { action = "view" } = {}) {
  return listWorkFlowDomainAdapterContracts().filter((contract) => capabilities?.pages?.[contract.pageId]?.[action] === true);
}

export function assertWorkFlowDomainAccess(domainType, capabilities, action = "view") {
  const definition = getWorkFlowDomainAdapter(domainType);
  if (!definition) throw Object.assign(new Error("Domain type not found."), { code: "NOT_FOUND", status: 404 });
  const pageId = WORK_FLOW_DOMAIN_PAGE[domainType];
  if (!capabilities?.pages?.[pageId]?.[action]) throw Object.assign(new Error("The source application does not permit this operation."), { code: "ACCESS_DENIED", status: 403, details: { domainType, sourcePage: pageId, action } });
  return { domainType, pageId, definition };
}
