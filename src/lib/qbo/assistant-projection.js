export function projectQboAssistantSnapshot(snapshot = {}) {
  return {
    summary: snapshot?.summary || {},
    dailySummary: snapshot?.dailySummary || {},
    cashPosition: snapshot?.cashPosition || {},
    lineCoverage: snapshot?.lineCoverage || {},
    accountantPacket: snapshot?.accountantPacket || {},
    monthClose: {
      ...(snapshot?.monthClose || {}),
      checklist: (snapshot?.monthClose?.checklist || []).slice(0, 20),
    },
    exceptionRules: {
      ...(snapshot?.exceptionRules || {}),
      rules: (snapshot?.exceptionRules?.rules || []).slice(0, 20),
      matches: (snapshot?.exceptionRules?.matches || []).slice(0, 20),
    },
    vendorSpend: (snapshot?.vendorSpend || []).slice(0, 12),
    projectMargins: (snapshot?.projectMargins || []).slice(0, 12),
  };
}
