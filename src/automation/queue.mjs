export function enqueueVideo(queue, item) {
  const existing = queue.items.find((i) => i.videoId === item.videoId);
  if (existing) return { queue, item: existing, created: false };
  const position = queue.items.length ? Math.max(...queue.items.map((i) => Number(i.position) || 0)) + 1 : 1;
  const entry = {
    position,
    status: "queued",
    detectedAt: new Date().toISOString(),
    attempts: 0,
    ...item,
  };
  queue.items.push(entry);
  return { queue, item: entry, created: true };
}

export function nextQueued(queue) {
  const now = Date.now();
  return queue.items
    .filter((i) => i.status === "queued" && (!i.notBefore || Date.parse(i.notBefore) <= now))
    .sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0) || String(a.detectedAt).localeCompare(String(b.detectedAt)))[0] || null;
}

export function markQueueItem(queue, videoId, patch) {
  const item = queue.items.find((i) => i.videoId === videoId);
  if (!item) return null;
  Object.assign(item, patch, { updatedAt: new Date().toISOString() });
  return item;
}

export function queueSummary(queue) {
  const counts = {};
  for (const item of queue.items) counts[item.status] = (counts[item.status] || 0) + 1;
  return { total: queue.items.length, counts };
}
