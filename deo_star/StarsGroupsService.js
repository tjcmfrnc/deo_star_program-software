function StarsGroups_adminBundle_() {
  const groups = StarsGroups_list_();
  const memberships = StarsGroupMembers_list_();
  const groupsById = {};
  const memberCountByGroup = {};
  const knownByEmail = {};

  groups.forEach(function (group) {
    groupsById[group.id] = group;
    memberCountByGroup[group.id] = 0;
  });

  const addKnown = function (emailValue, nameValue) {
    const email = String(emailValue || '').trim().toLowerCase();
    if (!email) return;
    const name = String(nameValue || '').trim();
    const fallbackName = prettifyFromEmail_(email);
    if (!knownByEmail[email]) {
      knownByEmail[email] = { email: email, name: name || fallbackName };
    } else if (name && (
      !knownByEmail[email].name ||
      knownByEmail[email].name === fallbackName ||
      knownByEmail[email].name === email
    )) {
      knownByEmail[email].name = name;
    }
  };

  memberships.forEach(function (member) {
    addKnown(member.email, member.name);
    if (memberCountByGroup[member.groupId] != null) {
      memberCountByGroup[member.groupId]++;
    }
  });

  (Stars_readLedger_() || []).forEach(function (entry) {
    addKnown(entry.userEmail, entry.userName);
  });

  try {
    (StarsAdmins_list_() || []).forEach(function (admin) {
      addKnown(admin.email, admin.name);
    });
  } catch (_) {}

  try {
    const viewer = getViewer_();
    addKnown(viewer && viewer.email, viewer && viewer.name);
  } catch (_) {}

  const membershipByEmail = {};
  memberships.forEach(function (member) {
    membershipByEmail[String(member.email || '').toLowerCase()] = member;
  });

  const adminGroups = groups.map(function (group) {
    return Object.assign({}, group, {
      memberCount: Number(memberCountByGroup[group.id] || 0)
    });
  });

  const members = Object.keys(knownByEmail).map(function (email) {
    const known = knownByEmail[email];
    const membership = membershipByEmail[email] || null;
    const group = membership ? groupsById[membership.groupId] : null;
    return {
      email: email,
      name: String((membership && membership.name) || known.name || '').trim() || prettifyFromEmail_(email),
      groupId: group ? group.id : '',
      group: group ? Object.assign(StarsGroups_publicGroup_(group), { enabled: group.enabled }) : null,
      updatedAt: membership ? membership.updatedAt : '',
      updatedBy: membership ? membership.updatedBy : ''
    };
  }).sort(function (a, b) {
    return a.name.localeCompare(b.name) || a.email.localeCompare(b.email);
  });

  return {
    groups: adminGroups,
    members: members
  };
}

function starsGroupsAdminBundle() {
  requireAdmin_();
  return StarsGroups_adminBundle_();
}

function starsGroupsSave(payload) {
  requireAdmin_();
  const viewer = getViewer_();
  const item = StarsGroups_save_(payload || {}, viewer && viewer.email);
  return { ok: true, item: item, bundle: StarsGroups_adminBundle_() };
}

function starsGroupsDelete(payload) {
  requireAdmin_();
  const result = StarsGroups_delete_(payload && (payload.id || payload.groupId));
  return Object.assign({ ok: true, bundle: StarsGroups_adminBundle_() }, result);
}

function starsGroupMemberAssign(payload) {
  requireAdmin_();
  payload = payload || {};
  const email = String(payload.email || '').trim().toLowerCase();
  let name = String(payload.name || '').trim();
  if (!name && email) {
    try { name = resolveUserName_(email); } catch (_) {}
  }
  if (!name) name = prettifyFromEmail_(email);

  const viewer = getViewer_();
  const item = StarsGroupMembers_assign_({
    email: email,
    name: name,
    groupId: payload.groupId
  }, viewer && viewer.email);
  return { ok: true, item: item, bundle: StarsGroups_adminBundle_() };
}

function starsGroupMemberRemove(payload) {
  requireAdmin_();
  const result = StarsGroupMembers_remove_(payload && payload.email);
  return Object.assign({ ok: true, bundle: StarsGroups_adminBundle_() }, result);
}

function StarsGroups_attachToBoard_(board, groupMap) {
  const map = groupMap || StarsGroups_publicMap_();
  (board || []).forEach(function (member) {
    const email = String(member && member.email || '').trim().toLowerCase();
    member.group = email && map[email] ? map[email] : null;
  });
  return board;
}
