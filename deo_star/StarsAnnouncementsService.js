function starsAnnouncementsListPublished(args) {
  requireSignedIn_();
  args = args || {};
  return Announcements_listPublished_(args.limit || 6);
}

function starsAnnouncementsAdminList() {
  requireAdmin_();
  return Announcements_listAdmin_();
}

function starsAnnouncementsSave(payload) {
  requireAdmin_();
  var viewer = getViewer_();
  var item = Announcements_upsert_(payload || {}, viewer && viewer.email);
  return {
    ok: true,
    item: item,
    items: Announcements_listAdmin_(),
    published: Announcements_listPublished_(20)
  };
}

function starsAnnouncementsSetStatus(payload) {
  requireAdmin_();
  payload = payload || {};
  var id = String(payload.id || '').trim();
  var status = String(payload.status || '').trim();
  if (!id) throw new Error('Announcement ID is required.');
  if (!status) throw new Error('Announcement status is required.');

  var viewer = getViewer_();
  var item = Announcements_setStatus_(id, status, viewer && viewer.email);
  return {
    ok: true,
    item: item,
    items: Announcements_listAdmin_(),
    published: Announcements_listPublished_(20)
  };
}
