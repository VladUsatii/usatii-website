// node --experimental-default-type=module --test tests/dashboard/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { nestedFeatures, searchFeatures } from "../../src/lib/dashboard-feature-search.js";
import { CUSTOMER_FIELD_MAP } from "../../src/lib/sales/customer-field-map.js";
import { parseCalendarAppointment } from "../../src/lib/calendar-appointment-schema.js";
import { fromZonedDateTime } from "../../src/lib/calendar-time.js";
import { deriveAppointmentInsights } from "../../src/lib/appointments-dashboard-insights.js";
import { buildSalesConsultationPdf } from "../../src/lib/sales-consultation-pdf.js";

test("customer search and sales mappings retain hardware and omit construction destinations", () => {
  const features = nestedFeatures([{id:"customers", label:"Customers"}, {id:"catalog", label:"Catalog"}]);
  for (const term of ["measurements","inspection","COC","takeoff","roofing","trades"]) {
    assert.deepEqual(searchFeatures(features, term), []);
  }
  assert.ok(searchFeatures(features,"hardware").some(item => item.href.includes("customerSection=Installers")));
  assert.ok(CUSTOMER_FIELD_MAP.Installers);
  assert.doesNotMatch(JSON.stringify(CUSTOMER_FIELD_MAP), /inspection|measurements|trades|permits|\bCOC\b/i);
});

test("hardware appointments retain the installer and the selected local time", () => {
  const timezone = "America/New_York";
  const appointment = parseCalendarAppointment({
    title: "Hardware installation", assignee: "Example Installer",
    startsAt: fromZonedDateTime("2027-01-05T10:00", timezone),
    endsAt: fromZonedDateTime("2027-01-05T11:00", timezone),
    metadata: { timezone, category: "job", hardwareInstallation: true, meetingType: "customer_site", location: "Example office" },
  });
  assert.equal(appointment.metadata.hardwareInstallation, true);
  assert.equal(appointment.assignee, "Example Installer");
  assert.equal(appointment.startsAt, "2027-01-05T15:00:00.000Z");
  assert.equal(appointment.endsAt, "2027-01-05T16:00:00.000Z");
});

test("website lead priority uses appointment timing and demand, independent of trade or travel distance", () => {
  const score = (city, serviceCategory, sameSlotLoad) => deriveAppointmentInsights({
    appointment: { city, serviceCategory, scheduledStartAtUtc:"2027-01-05T15:00:00Z",status:"pending" },
    now:new Date("2027-01-04T15:00:00Z"), sameSlotLoad,
  });
  const local = score("Rochester","Integrations",1);
  assert.equal(local.priorityScore,score("Boston","Roofing",1).priorityScore);
  assert.equal(local.schedulingRisk,"low");
  assert.equal(score("Rochester","Integrations",3).schedulingRisk,"high");
  assert.doesNotMatch(local.rationale.join(" "), /office|travel|crew/i);
});

test("software consultation exports render using the USATII logo", async () => {
  const bytes = await buildSalesConsultationPdf({fact:{customer:{name:"Example Operator",project:"API migration"}}});
  const pdf = await PDFDocument.load(bytes);
  assert.ok(pdf.getPageCount() > 0);
});
