function ids(value) {
  return new Set((Array.isArray(value) ? value : []).map(String));
}

function supervisorChain(userId, peopleById) {
  const chain = new Set();
  const queue = [String(userId)];
  while (queue.length) {
    const cursor = peopleById.get(queue.shift());
    const supervisorIds = cursor?.supervisorUserIds || (cursor?.supervisorUserId ? [cursor.supervisorUserId] : []);
    for (const supervisorId of supervisorIds.map(String)) {
      if (chain.has(supervisorId)) continue;
      chain.add(supervisorId);
      queue.push(supervisorId);
    }
  }
  return chain;
}

export function calendarAccessFor({ viewer, appointment, people = [] } = {}) {
  if (!viewer || !appointment) return "none";
  const viewerId = String(viewer.id);
  const metadata = appointment.metadata || {};
  const decisionMakers = ids(metadata.decisionMakerIds);
  const participants = ids(metadata.participantIds);
  const owners = ids(metadata.ownerIds);
  if(!owners.size&&appointment.createdByUserId)owners.add(String(appointment.createdByUserId));
  if (decisionMakers.has(viewerId) || owners.has(viewerId) || participants.has(viewerId) || appointment.createdByUserId === viewerId) return "full";

  const peopleById = new Map(people.map((person) => [String(person.id), person]));
  const viewerChain = supervisorChain(viewerId, peopleById);
  const ownerPeople = [...owners].map((ownerId) => peopleById.get(ownerId)).filter(Boolean);
  const viewerIsAdmin = String(viewer.role || "").toLowerCase() === "admin";
  const hasHigherOwner = ownerPeople.some((owner) => String(owner.role || "").toLowerCase() === "admin" && !viewerIsAdmin || viewerChain.has(String(owner.id)));
  if (hasHigherOwner) return "busy";

  if (viewerIsAdmin) return "full";
  const viewerDescendants = people.filter((person) => supervisorChain(person.id, peopleById).has(viewerId)).map((person) => String(person.id));
  if ([...owners].some((ownerId) => viewerDescendants.includes(ownerId))) return "full";

  const rawVisibility=metadata.visibility||"personal",visibility=rawVisibility==="public"?"team":rawVisibility==="default"||rawVisibility==="private"?"personal":rawVisibility;
  if (visibility === "personal") return owners.has(viewerId) ? "full" : "none";
  if (visibility === "team") {
    const viewerSupervisors=new Set((peopleById.get(viewerId)?.supervisorUserIds || (peopleById.get(viewerId)?.supervisorUserId ? [peopleById.get(viewerId).supervisorUserId] : [])).map(String));
    const peerIds=people.filter((person)=>(person.supervisorUserIds || (person.supervisorUserId ? [person.supervisorUserId] : [])).map(String).some((id)=>viewerSupervisors.has(id))).map((person)=>String(person.id));
    const teamIds = new Set([viewerId, ...viewerDescendants,...peerIds]);
    return [...owners].some((ownerId) => teamIds.has(ownerId)) ? "full" : "none";
  }
  if (visibility === "department") return metadata.department && metadata.department === viewer.department ? "full" : "none";
  if (visibility === "company") return "full";
  return "none";
}

export function redactCalendarAppointment(appointment, access) {
  if (access === "none") return null;
  if (access === "full") return { ...appointment, access: "full" };
  return {
    id: appointment.id,
    occurrenceId: appointment.occurrenceId,
    seriesEntryId: appointment.seriesEntryId,
    type: "appointment",
    title: "Busy",
    startsAt: appointment.startsAt,
    endsAt: appointment.endsAt,
    status: "Busy",
    customerId: null,
    assignee: "",
    body: "",
    metadata: { redacted: true, calendarColor: "gray", category: "busy", availability: "busy" },
    access: "busy",
    isRecurringOccurrence: Boolean(appointment.isRecurringOccurrence),
  };
}

export function canDecideCalendarAppointment(viewer, appointment) {
  const decisionMakers = ids(appointment?.metadata?.decisionMakerIds);
  const owners = ids(appointment?.metadata?.ownerIds);
  return Boolean(viewer?.id && (owners.has(String(viewer.id)) || decisionMakers.has(String(viewer.id)) || appointment?.createdByUserId === String(viewer.id)));
}

export function redactCustomerCalendarEntries(customer, viewer, people) {
  if (!customer) return customer;
  return { ...customer, entries: (customer.entries || []).map((entry) => entry.type === "appointment" ? redactCalendarAppointment(entry, calendarAccessFor({ viewer, appointment: entry, people })) : entry).filter(Boolean) };
}

export const __calendarPolicyTestUtils = { supervisorChain };
