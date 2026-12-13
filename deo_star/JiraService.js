// ===== Jira Service Management: Queue fetch =====
function JiraService_fetchQueue_(queueId, limitPerPage) {
  const sdId = CONFIG.SERVICE_DESK_ID;
  const headers = Object.assign({}, getAuthHeaders_(), { 'X-ExperimentalApi': 'true', 'Accept': 'application/json' });

  const base = CONFIG.JIRA_BASE + '/rest/servicedeskapi/servicedesk/' +
               encodeURIComponent(sdId) + '/queue/' + encodeURIComponent(queueId) + '/issue';

  let url = base + '?limit=' + (Number(limitPerPage) || 50);
  const all = [];
  let guard = 0;

  while (url && guard++ < 200) {
    const res = urlFetchWithRetry_(url, { method: 'get', headers, muteHttpExceptions: true });
    const code = res.getResponseCode();
    if (code < 200 || code >= 300) throw new Error(`HTTP ${code}: ${res.getContentText()}`);

    const body = JSON.parse(res.getContentText());
    const items = body.values || body.issues || body.data || [];
    all.push(...items);

    const nextLink = body?._links?.next ? absolutize_(CONFIG.JIRA_BASE, body._links.next) : null;
    const isLast = body.isLastPage === true || body.isLast === true || !nextLink;
    if (isLast) break;
    url = nextLink;
  }
  return all;
}

function JiraService_fetchXSDEOQueue_() {
  return JiraService_fetchQueue_(CONFIG.QUEUES.ALL_OPEN.id, 50);
}

function urlFetchWithRetry_(url, options, maxRetries = 4) {
  let attempt = 0, lastErr = null;
  while (attempt <= maxRetries) {
    try {
      const res = UrlFetchApp.fetch(url, options);
      const code = res.getResponseCode();
      if (code >= 200 && code < 300) return res;
      if (code === 429) {
        const retryAfter = Number(res.getHeaders()['Retry-After'] || 2);
        Utilities.sleep((retryAfter || 2) * 1000);
      } else if (code >= 500) {
        Utilities.sleep(Math.pow(2, attempt) * 500);
      } else {
        throw new Error(`HTTP ${code}: ${res.getContentText()}`);
      }
    } catch (e) {
      lastErr = e; Utilities.sleep(Math.pow(2, attempt) * 500);
    }
    attempt++;
  }
  throw lastErr || new Error('Request failed.');
}

function absolutize_(base, href) {
  if (!href) return null;
  if (/^https?:\/\//i.test(href)) return href;
  if (href.startsWith('/')) return base.replace(/\/+$/, '') + href;
  return base.replace(/\/+$/, '') + '/' + href.replace(/^\/+/, '');
}
