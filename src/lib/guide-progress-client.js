export async function writeGuideWork(body) {
  const response = await fetch('/api/dashboard/guides', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Unable to save progress. Please retry.');
  window.dispatchEvent(new CustomEvent('guide-progress-updated'));
  return data.record;
}
