إليك كود Cloudflare Worker الكامل والنهائي لبوت Hult Prize BATU، مدمج فيه كافة الإضافات والتعديلات الأخيرة في نسخة واحدة جاهزة للنسخ والـ Deploy:
 * ➕ إضافة عضو بالـ ID للأونر والأدمن لإضافة وتفعيل أي عضو مباشرة بالـ Telegram ID حتى لو لم يبدأ البوت بعد.
 * 📩 إرسال شكوى أو اقتراح للأعضاء المفعّلين لإرسال شكاواهم/مقترحاتهم مباشرة للأونر والأدمن مع بياناتهم وزر إدارة سريع.
 * 🔁 إعادة طلب تسجيل للحسابات قيد الانتظار (pending) أو الموقوفة (suspended) لإعادة إدخال البيانات وفتح طلب جديد.
 * نقل العضو (🚚 نقل لتخصص / تيم) مقيد بالتيمات المسجلة فعلياً في hp_teams مع ربط قيادة التيم تلقائياً.
 * النسخة الاحتياطية اليومية الكاملة (hp_users, hp_teams, hp_warnings) بتاريخ اليوم إلى قناة BACKUP_CHANNEL_ID (أو OWNER_ID) الساعة 12:00 منتصف الليل بتوقيت القاهرة (0 22 * * *) + أمر /backup للتجربة.
 * مترجم رسائل الأخطاء بالعربي (translateErrorToArabic) وتعديل البيانات الشخصية (✏️ تعديل بياناتي) وتعديل اسم التيم حسب الرتبة.
const DEPARTMENTS = {
  Startups: '🚀 Startups Team',
  Events: '🎯 Events Team',
  Marketing: '📢 Marketing & Communications',
  Partnerships: '🤝 Partnerships & Collaborations',
  Experts: '⚖️ Experts & Judges Support'
};

const ROLES_AR = {
  member: 'عضو (Member)',
  leader: 'ليدر تيم (Team Leader)',
  supervisor: 'مشرف (Supervisor)',
  head: 'هيد التخصص (Head)',
  admin: 'أدمن عام (Admin)',
  owner: 'الأونر (Owner)'
};

const USER_SELECT =
  'telegram_id,username,full_name,phone,academic_year,department,team_name,role,status,leader_id,supervisor_id,head_id,warnings_count';

function getConfig(env) {
  return {
    botToken: (env.BOT_TOKEN || '').trim(),
    sbUrl: (env.SUPABASE_URL || '').trim().replace(/\/+$/, ''),
    sbKey: (env.SUPABASE_SERVICE_KEY || '').trim(),
    ownerId: Number((env.OWNER_ID || '0').trim()),
    backupChannelId: (env.BACKUP_CHANNEL_ID || '').trim()
  };
}

function translateErrorToArabic(rawError) {
  const msg = String(rawError || '');
  const lower = msg.toLowerCase();

  if (
    lower.includes('23505') ||
    lower.includes('duplicate key') ||
    lower.includes('already exists') ||
    lower.includes('unique constraint')
  ) {
    if (lower.includes('team_name') || lower.includes('hp_teams')) {
      return '⚠️ اسم التيم مكرر بالفعل في هذا التخصص، اختر اسماً آخر.';
    }
    if (lower.includes('phone')) {
      return '⚠️ رقم التليفون هذا مسجل مسبقاً.';
    }
    if (lower.includes('full_name') || lower.includes('name')) {
      return '⚠️ الاسم مكرر بالفعل، اكتب اسماً مميزاً أو ثلاثياً أوضح.';
    }
    return '⚠️ هذا الاسم أو البيان مكرر ومسجل بالفعل.';
  }

  if (
    lower.includes('42501') ||
    lower.includes('row-level security') ||
    lower.includes('permission denied') ||
    msg.includes('(401)') ||
    msg.includes('(403)')
  ) {
    return '⚠️ لا توجد صلاحية كافية لإتمام هذه العملية حالياً.';
  }

  if (
    lower.includes('23502') ||
    lower.includes('null value') ||
    lower.includes('invalid input syntax') ||
    lower.includes('22p02')
  ) {
    return '⚠️ هناك بيانات ناقصة أو بصيغة غير صحيحة، راجع ما أدخلته وأعد المحاولة.';
  }

  if (
    lower.includes('fetch failed') ||
    lower.includes('network') ||
    lower.includes('timeout') ||
    lower.includes('econnreset') ||
    msg.includes('(502)') ||
    msg.includes('(503)') ||
    msg.includes('(504)')
  ) {
    return '⚠️ تعذر الاتصال بالخادم مؤقتاً، حاول مرة أخرى بعد قليل.';
  }

  if (lower.includes('message is too long')) {
    return '⚠️ طول الرسالة تجاوز الحد المسموح في تليجرام.';
  }
  if (lower.includes("can't parse entities")) {
    return '⚠️ حدث خطأ في تنسيق نص الرسالة، حاول مرة أخرى بدون رموز خاصة زائدة.';
  }

  return '⚠️ حدث خطأ غير متوقع أثناء تنفيذ العملية، حاول مرة أخرى.';
}

async function sbFetch(cfg, path, options = {}) {
  const res = await fetch(`${cfg.sbUrl}/rest/v1/${path}`, {
    ...options,
    headers: {
      'apikey': cfg.sbKey,
      'Authorization': `Bearer ${cfg.sbKey}`,
      'Content-Type': 'application/json',
      'Prefer': options.prefer || 'return=representation',
      ...(options.headers || {})
    }
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Supabase (${res.status}): ${text}`);
  }
  return text ? JSON.parse(text) : null;
}

async function getUser(cfg, tgId) {
  const data = await sbFetch(cfg, `hp_users?telegram_id=eq.${tgId}&select=${USER_SELECT}&limit=1`);
  return data && data.length ? data[0] : null;
}

async function searchUsersByName(cfg, queryName, department = null) {
  const clean = queryName.trim();
  if (!clean) return [];
  let path = `hp_users?full_name=ilike.*${encodeURIComponent(clean)}*&select=${USER_SELECT}&limit=8`;
  if (department) {
    path += `&department=eq.${encodeURIComponent(department)}`;
  }
  const res = await sbFetch(cfg, path);
  if ((!res || res.length === 0) && department) {
    return (
      (await sbFetch(cfg, `hp_users?full_name=ilike.*${encodeURIComponent(clean)}*&select=${USER_SELECT}&limit=8`)) ||
      []
    );
  }
  return res || [];
}

async function getState(cfg, tgId) {
  const data = await sbFetch(cfg, `hp_states?telegram_id=eq.${tgId}&select=telegram_id,step,data&limit=1`);
  return data && data.length ? data[0] : null;
}

async function setState(cfg, tgId, step, data = {}) {
  await sbFetch(cfg, 'hp_states', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=minimal',
    body: JSON.stringify({
      telegram_id: tgId,
      step,
      data,
      updated_at: new Date().toISOString()
    })
  });
}

async function clearState(cfg, tgId) {
  await sbFetch(cfg, `hp_states?telegram_id=eq.${tgId}`, {
    method: 'DELETE',
    prefer: 'return=minimal'
  });
}

async function tgCall(cfg, method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${cfg.botToken}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return res.json();
}

async function tgSendSafe(cfg, payload) {
  let res = await tgCall(cfg, 'sendMessage', payload);
  if (res && !res.ok && res.parameters && res.parameters.retry_after) {
    const waitMs = (Number(res.parameters.retry_after) + 1) * 1000;
    await new Promise(resolve => setTimeout(resolve, waitMs));
    res = await tgCall(cfg, 'sendMessage', payload);
  }
  return res;
}

async function sendLongMessage(cfg, chatId, text, replyMarkup = null) {
  const maxLen = 3800;
  if (text.length <= maxLen) {
    const payload = { chat_id: chatId, text, parse_mode: 'Markdown' };
    if (replyMarkup) payload.reply_markup = replyMarkup;
    return tgSendSafe(cfg, payload);
  }
  const lines = text.split('\n');
  let chunk = '';
  for (let i = 0; i < lines.length; i++) {
    if ((chunk + '\n' + lines[i]).length > maxLen) {
      await tgSendSafe(cfg, { chat_id: chatId, text: chunk, parse_mode: 'Markdown' });
      chunk = lines[i];
    } else {
      chunk = chunk ? chunk + '\n' + lines[i] : lines[i];
    }
  }
  if (chunk) {
    const payload = { chat_id: chatId, text: chunk, parse_mode: 'Markdown' };
    if (replyMarkup) payload.reply_markup = replyMarkup;
    await tgSendSafe(cfg, payload);
  }
}

async function sendInBatches(cfg, chatIds, buildPayload, batchSize = 15, delayMs = 650) {
  const uniqueIds = Array.from(new Set((chatIds || []).filter(Boolean)));
  let sentCount = 0;

  for (let i = 0; i < uniqueIds.length; i += batchSize) {
    const slice = uniqueIds.slice(i, i + batchSize);
    const results = await Promise.all(
      slice.map(id => tgSendSafe(cfg, { chat_id: id, ...buildPayload(id) }))
    );
    for (const r of results) {
      if (r && r.ok) sentCount++;
    }
    if (i + batchSize < uniqueIds.length) {
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }

  return sentCount;
}

async function sendBackupDocument(cfg) {
  const targetChatId = cfg.backupChannelId || (cfg.ownerId ? String(cfg.ownerId) : '');
  if (!targetChatId || !cfg.botToken) return { ok: false, description: 'Missing target chat or bot token' };

  const [users, teams, warnings] = await Promise.all([
    sbFetch(cfg, `hp_users?select=${USER_SELECT}&order=telegram_id.asc`),
    sbFetch(cfg, 'hp_teams?select=id,department,team_name,leader_id,supervisor_id,head_id&order=id.asc'),
    sbFetch(
      cfg,
      'hp_warnings?select=id,target_telegram_id,issued_by_telegram_id,department,team_name,warning_level,reason,created_at&order=id.asc'
    )
  ]);

  const todayDate = new Date().toISOString().slice(0, 10);
  const backupPayload = {
    exported_at: new Date().toISOString(),
    date: todayDate,
    counts: {
      users: (users || []).length,
      teams: (teams || []).length,
      warnings: (warnings || []).length
    },
    hp_users: users || [],
    hp_teams: teams || [],
    hp_warnings: warnings || []
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(backupPayload, null, 2));
  const form = new FormData();
  form.append('chat_id', targetChatId);
  form.append(
    'caption',
    `💾 نسخة احتياطية كاملة — Hult Prize BATU\n📅 التاريخ: ${todayDate}\n👥 الأعضاء: ${backupPayload.counts.users} | 📌 التيمات: ${backupPayload.counts.teams} | ⚠️ التحذيرات: ${backupPayload.counts.warnings}`
  );
  form.append(
    'document',
    new Blob([jsonBytes], { type: 'application/json' }),
    `hult-prize-backup-${todayDate}.json`
  );

  const res = await fetch(`https://api.telegram.org/bot${cfg.botToken}/sendDocument`, {
    method: 'POST',
    body: form
  });
  return res.json();
}

function isAdminOrOwner(user, tgId, ownerId) {
  return (ownerId && tgId === ownerId) || (user && ['admin', 'owner'].includes(user.role) && user.status === 'active');
}

function canLinkTeams(user, tgId, ownerId) {
  return isAdminOrOwner(user, tgId, ownerId) || (user && user.role === 'supervisor' && user.status === 'active');
}

function canIssueWarnings(user, tgId, ownerId) {
  return (
    isAdminOrOwner(user, tgId, ownerId) ||
    (user && ['leader', 'supervisor', 'head'].includes(user.role) && user.status === 'active')
  );
}

function canViewDepartmentOverview(user, tgId, ownerId) {
  return isAdminOrOwner(user, tgId, ownerId) || (user && user.role === 'head' && user.status === 'active');
}

async function renameTeamCascade(cfg, department, oldTeamName, newTeamName, leaderId = null) {
  const cleanNew = newTeamName.trim();
  if (!cleanNew || cleanNew === oldTeamName) return;

  const teamFilter = leaderId
    ? `hp_teams?department=eq.${encodeURIComponent(department)}&leader_id=eq.${leaderId}`
    : `hp_teams?department=eq.${encodeURIComponent(department)}&team_name=eq.${encodeURIComponent(oldTeamName)}`;

  const usersFilter = leaderId
    ? `hp_users?department=eq.${encodeURIComponent(department)}&or=(telegram_id.eq.${leaderId},leader_id.eq.${leaderId})`
    : `hp_users?department=eq.${encodeURIComponent(department)}&team_name=eq.${encodeURIComponent(oldTeamName)}`;

  await Promise.all([
    sbFetch(cfg, teamFilter, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: JSON.stringify({ team_name: cleanNew })
    }),
    sbFetch(cfg, usersFilter, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: JSON.stringify({ team_name: cleanNew })
    })
  ]);
}

async function notifyAdminsAndOwner(cfg, text, replyMarkup = null) {
  const admins = await sbFetch(cfg, 'hp_users?role=in.(admin,owner)&status=eq.active&select=telegram_id');
  const notifyIds = [cfg.ownerId, ...(admins || []).map(a => a.telegram_id)].filter(Boolean);
  await sendInBatches(cfg, notifyIds, () => {
    const payload = { text, parse_mode: 'Markdown' };
    if (replyMarkup) payload.reply_markup = replyMarkup;
    return payload;
  });
}

async function notifyDepartmentHeads(cfg, department, text, excludeId = null) {
  const heads = await sbFetch(
    cfg,
    `hp_users?department=eq.${encodeURIComponent(department)}&role=eq.head&status=eq.active&select=telegram_id`
  );
  const ids = (heads || []).map(h => h.telegram_id).filter(id => !excludeId || id !== excludeId);
  await sendInBatches(cfg, ids, () => ({ text, parse_mode: 'Markdown' }));
}

async function findDeptHeadId(cfg, department) {
  const heads = await sbFetch(
    cfg,
    `hp_users?department=eq.${encodeURIComponent(department)}&role=eq.head&status=eq.active&select=telegram_id&limit=1`
  );
  return heads && heads[0] ? heads[0].telegram_id : null;
}

async function syncTeamHierarchy(cfg, { department, teamName, leaderId, supervisorId, headId }) {
  const resolvedHeadId = headId || (await findDeptHeadId(cfg, department));

  await sbFetch(cfg, 'hp_teams', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=minimal',
    body: JSON.stringify({
      department,
      team_name: teamName,
      leader_id: leaderId ?? null,
      supervisor_id: supervisorId ?? null,
      head_id: resolvedHeadId ?? null
    })
  });

  const tasks = [];

  if (resolvedHeadId) {
    tasks.push(
      sbFetch(cfg, `hp_users?telegram_id=eq.${resolvedHeadId}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: JSON.stringify({ role: 'head', department, status: 'active' })
      })
    );
  }

  if (leaderId) {
    const patchLeader = { role: 'leader', department, team_name: teamName, status: 'active' };
    if (resolvedHeadId) patchLeader.head_id = resolvedHeadId;
    if (supervisorId) patchLeader.supervisor_id = supervisorId;
    tasks.push(
      sbFetch(cfg, `hp_users?telegram_id=eq.${leaderId}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: JSON.stringify(patchLeader)
      })
    );
  }

  if (supervisorId) {
    const patchSup = { role: 'supervisor', department, team_name: teamName, status: 'active' };
    if (resolvedHeadId) patchSup.head_id = resolvedHeadId;
    tasks.push(
      sbFetch(cfg, `hp_users?telegram_id=eq.${supervisorId}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: JSON.stringify(patchSup)
      })
    );
  }

  const patchMembers = {};
  if (leaderId) patchMembers.leader_id = leaderId;
  if (supervisorId) patchMembers.supervisor_id = supervisorId;
  if (resolvedHeadId) patchMembers.head_id = resolvedHeadId;

  if (Object.keys(patchMembers).length > 0) {
    tasks.push(
      sbFetch(
        cfg,
        `hp_users?department=eq.${encodeURIComponent(department)}&team_name=eq.${encodeURIComponent(teamName)}&role=eq.member`,
        {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: JSON.stringify(patchMembers)
        }
      )
    );
  }

  await Promise.all(tasks);
}

async function linkDepartmentToHead(cfg, department, headId) {
  await Promise.all([
    sbFetch(cfg, `hp_users?department=eq.${encodeURIComponent(department)}&role=neq.head`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: JSON.stringify({ head_id: headId })
    }),
    sbFetch(cfg, `hp_teams?department=eq.${encodeURIComponent(department)}`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: JSON.stringify({ head_id: headId })
    })
  ]);
}

async function getScopedUsers(cfg, user, tgId) {
  let query = `hp_users?status=eq.active&select=${USER_SELECT}`;
  if (user.role === 'leader') {
    query += `&department=eq.${encodeURIComponent(user.department)}&team_name=eq.${encodeURIComponent(user.team_name)}`;
  } else if (user.role === 'supervisor') {
    query += `&department=eq.${encodeURIComponent(user.department)}&or=(supervisor_id.eq.${tgId},telegram_id.eq.${tgId})`;
  } else if (user.role === 'head') {
    query += `&department=eq.${encodeURIComponent(user.department)}`;
  } else if (!['admin', 'owner'].includes(user.role)) {
    return [];
  }
  return (await sbFetch(cfg, `${query}&order=department.asc,team_name.asc,role.asc`)) || [];
}

async function getWarningHistory(cfg, targetTelegramId) {
  return (
    (await sbFetch(
      cfg,
      `hp_warnings?target_telegram_id=eq.${targetTelegramId}&select=id,team_name,warning_level,reason,created_at&order=created_at.desc&limit=25`
    )) || []
  );
}

function formatWarningHistory(targetUser, warnings) {
  if (!warnings || warnings.length === 0) {
    return (
      `📜 **سجل تحذيرات الغياب — ${targetUser.full_name}**\n` +
      `• **التخصص:** ${DEPARTMENTS[targetUser.department] || targetUser.department}\n` +
      `• **التيم:** ${targetUser.team_name}\n` +
      `• **الرصيد الحالي:** ${targetUser.warnings_count || 0} / 3\n\n` +
      `✅ لا توجد تحذيرات غياب مسجلة لهذا العضو.`
    );
  }

  const items = warnings.map((w, idx) => {
    const dateStr = w.created_at ? new Date(w.created_at).toLocaleDateString('ar-EG') : 'غير محدد';
    const levelIcon = w.warning_level === 1 ? '⚠️' : w.warning_level === 2 ? '🟠' : '🔴';
    return (
      `${idx + 1}. ${levelIcon} **تحذير مستوى (${w.warning_level} / 3)**\n` +
      `   • **السبب:** ${w.reason}\n` +
      `   • **التيم:** ${w.team_name} | **التاريخ:** ${dateStr}`
    );
  });

  return (
    `📜 **سجل تحذيرات الغياب الكامل — ${targetUser.full_name}**\n` +
    `• **التخصص:** ${DEPARTMENTS[targetUser.department] || targetUser.department}\n` +
    `• **التيم:** ${targetUser.team_name}\n` +
    `• **الحالة الحالية:** ${targetUser.status} (${targetUser.warnings_count || 0} / 3)\n` +
    `• **إجمالي السجلات:** ${warnings.length}\n\n` +
    `${items.join('\n\n')}`
  );
}

function getMainKeyboard(user, tgId, ownerId) {
  if (!user || user.status !== 'active') {
    return {
      keyboard: [
        [{ text: '🆔 الحصول على الـ ID الخاص بي' }],
        [{ text: '🔄 تحديث حالة الحساب' }, { text: '🔁 إعادة طلب تسجيل' }]
      ],
      resize_keyboard: true,
      is_persistent: true
    };
  }

  const keyboard = [
    [{ text: '👤 بياناتي ورتبتي' }, { text: '✏️ تعديل بياناتي' }],
    [{ text: '📩 إرسال شكوى أو اقتراح' }, { text: '🆔 الحصول على الـ ID الخاص بي' }]
  ];

  if (user.role === 'leader') {
    keyboard.push([{ text: '📤 إرسال تشكيل تيمي للإدارة' }, { text: '✏️ تعديل اسم تيمي' }]);
  }

  if (user.role === 'supervisor') {
    keyboard.push([{ text: '🔗 ربط تيم في تخصصي' }, { text: '✏️ تعديل اسم تيم' }]);
  }

  if (['leader', 'supervisor', 'head', 'admin', 'owner'].includes(user.role)) {
    keyboard.push([{ text: '⚠️ تحذير غياب' }, { text: '📜 سجل التحذيرات' }]);
    keyboard.push([{ text: '👥 عرض نطاق فريقي' }, { text: '📞 دليل الأرقام' }]);
  }

  if (['head', 'admin', 'owner'].includes(user.role)) {
    keyboard.push([{ text: '🏢 هيكلة تخصصي' }, { text: '📌 ملخص التيمات' }]);
    keyboard.push([{ text: '✏️ تعديل اسم تيم' }]);
  }

  if (isAdminOrOwner(user, tgId, ownerId)) {
    keyboard.push([{ text: '➕ إضافة عضو بالـ ID' }, { text: '🔍 ربط بالاسم والبحث' }]);
    keyboard.push([{ text: '🛠️ إدارة عضو / تيم' }, { text: '⚡ تفعيل / ترقية بالـ ID' }]);
    keyboard.push([{ text: '⏳ طلبات الانتظار' }, { text: '📢 بث إعلان موجّه' }]);
    keyboard.push([{ text: '📊 إحصائيات التخصصات' }]);
  }

  return { keyboard, resize_keyboard: true, is_persistent: true };
}

async function sendSearchMatches(cfg, chatId, title, matches, callbackPrefix, extraButtons = []) {
  const inline_keyboard = matches.map(u => [
    {
      text: `${u.full_name} (${u.phone} - ${u.role})`,
      callback_data: `${callbackPrefix}_${u.telegram_id}`
    }
  ]);
  for (const row of extraButtons) {
    inline_keyboard.push(row);
  }
  await tgSendSafe(cfg, {
    chat_id: chatId,
    text: title,
    parse_mode: 'Markdown',
    reply_markup: { inline_keyboard }
  });
}

async function showMemberManagementCard(cfg, chatId, targetUser) {
  await tgSendSafe(cfg, {
    chat_id: chatId,
    text:
      `🛠️ **إدارة العضو:**\n` +
      `• **الاسم:** ${targetUser.full_name}\n` +
      `• **التليفون:** \`${targetUser.phone}\`\n` +
      `• **التخصص:** ${DEPARTMENTS[targetUser.department] || targetUser.department}\n` +
      `• **التيم:** ${targetUser.team_name}\n` +
      `• **الرتبة:** ${ROLES_AR[targetUser.role] || targetUser.role}\n` +
      `• **الحالة:** ${targetUser.status}\n` +
      `• **تحذيرات الغياب:** ${targetUser.warnings_count || 0} / 3\n` +
      `• **الـ ID:** \`${targetUser.telegram_id}\``,
    parse_mode: 'Markdown',
    reply_markup: {
      inline_keyboard: [
        [
          { text: '🚚 نقل لتخصص / تيم', callback_data: `mgmt_move_${targetUser.telegram_id}` },
          { text: '🎖️ تغيير الرتبة', callback_data: `mgmt_role_${targetUser.telegram_id}` }
        ],
        [
          { text: '📜 سجل التحذيرات الكامل', callback_data: `whist_pick_${targetUser.telegram_id}` },
          { text: '🔄 تصفير التحذيرات', callback_data: `mgmt_resetwarn_${targetUser.telegram_id}` }
        ],
        [
          targetUser.status === 'suspended'
            ? { text: '✅ إعادة تفعيل', callback_data: `mgmt_active_${targetUser.telegram_id}` }
            : { text: '⛔ استبعاد / إيقاف', callback_data: `mgmt_suspend_${targetUser.telegram_id}` },
          { text: '🗑️ حذف نهائي', callback_data: `mgmt_delete_${targetUser.telegram_id}` }
        ]
      ]
    }
  });
}

async function applyAbsenceWarning(cfg, issuer, targetUser, reason) {
  const nextCount = Math.min(3, Number(targetUser.warnings_count || 0) + 1);
  const shouldEliminate = nextCount >= 3;
  const newStatus = shouldEliminate ? 'suspended' : targetUser.status;

  const [, updated] = await Promise.all([
    sbFetch(cfg, 'hp_warnings', {
      method: 'POST',
      prefer: 'return=minimal',
      body: JSON.stringify({
        target_telegram_id: targetUser.telegram_id,
        issued_by_telegram_id: issuer.telegram_id,
        department: targetUser.department,
        team_name: targetUser.team_name,
        warning_level: nextCount,
        reason
      })
    }),
    sbFetch(cfg, `hp_users?telegram_id=eq.${targetUser.telegram_id}&select=${USER_SELECT}`, {
      method: 'PATCH',
      body: JSON.stringify({
        warnings_count: nextCount,
        status: newStatus
      })
    })
  ]);

  const u = updated && updated[0] ? updated[0] : { ...targetUser, warnings_count: nextCount, status: newStatus };

  const badge =
    nextCount === 1
      ? '⚠️ **تحذير غياب أول (1 / 3)**'
      : nextCount === 2
      ? '🟠 **تحذير غياب ثاني (2 / 3)** — التحذير القادم يعني الاستبعاد'
      : '🔴 **تحذير غياب ثالث (3 / 3) — تم الاستبعاد تلقائياً**';

  await tgSendSafe(cfg, {
    chat_id: targetUser.telegram_id,
    text:
      `${badge}\n\n` +
      `• **التخصص:** ${DEPARTMENTS[u.department] || u.department}\n` +
      `• **التيم:** ${u.team_name}\n` +
      `• **السبب:** ${reason}\n` +
      `• **صادر من:** ${issuer.full_name} (${ROLES_AR[issuer.role] || issuer.role})\n\n` +
      (shouldEliminate
        ? '⛔ نظراً لاكتمال 3 تحذيرات غياب، تم إيقاف/استبعاد حسابك مؤقتاً من النشاط التشغيلي. تواصل مع الإدارة في حال وجود عذر رسمي.'
        : 'يرجى الالتزام بالحضور والمواعيد لتجنب تصاعد التحذيرات.'),
    parse_mode: 'Markdown',
    reply_markup: getMainKeyboard(u, targetUser.telegram_id, cfg.ownerId)
  });

  const reportText =
    `📋 **سجل تحذير غياب في ${DEPARTMENTS[u.department] || u.department}**\n\n` +
    `• **العضو:** ${u.full_name} (\`${u.phone}\`)\n` +
    `• **التيم:** ${u.team_name}\n` +
    `• **المستوى:** ${nextCount} / 3\n` +
    `• **السبب:** ${reason}\n` +
    `• **بواسطة:** ${issuer.full_name}\n` +
    `• **الحالة الحالية:** ${shouldEliminate ? '⛔ مستبعد / موقوف (suspended)' : 'نشط (active)'}`;

  await notifyDepartmentHeads(cfg, u.department, reportText, issuer.telegram_id);

  if (shouldEliminate) {
    await notifyAdminsAndOwner(
      cfg,
      `🚨 **استبعاد تلقائي بعد 3 تحذيرات غياب:**\n\n` +
        `• **العضو:** ${u.full_name} (\`${u.phone}\` | \`${u.telegram_id}\`)\n` +
        `• **التخصص:** ${DEPARTMENTS[u.department] || u.department}\n` +
        `• **التيم:** ${u.team_name}\n` +
        `• **آخر سبب:** ${reason}`,
      {
        inline_keyboard: [
          [
            { text: '✅ إعادة تفعيل وتصفير', callback_data: `mgmt_resetwarn_${u.telegram_id}` },
            { text: '🗑️ حذف نهائي', callback_data: `mgmt_delete_${u.telegram_id}` }
          ]
        ]
      }
    );
  }

  return u;
}

export default {
  async scheduled(event, env, ctx) {
    const cfg = getConfig(env);
    ctx.waitUntil(sendBackupDocument(cfg));
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    const cfg = getConfig(env);

    if (url.pathname === '/setup') {
      if (!cfg.botToken) {
        return new Response(JSON.stringify({ ok: false, error: 'BOT_TOKEN is missing' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      const webhookUrl = `${url.origin}/webhook`;
      const result = await tgCall(cfg, 'setWebhook', {
        url: webhookUrl,
        drop_pending_updates: true
      });
      return new Response(
        JSON.stringify(
          {
            webhookUrl,
            configCheck: {
              hasBotToken: Boolean(cfg.botToken),
              hasSupabaseUrl: Boolean(cfg.sbUrl),
              hasSupabaseKey: Boolean(cfg.sbKey),
              ownerId: cfg.ownerId,
              hasBackupChannelId: Boolean(cfg.backupChannelId)
            },
            telegramResponse: result
          },
          null,
          2
        ),
        { headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (request.method !== 'POST') {
      return new Response('Hult Prize BATU Bot Worker is active 🚀', { status: 200 });
    }

    let update;
    try {
      update = await request.json();
    } catch {
      return new Response('⚠️ تعذر قراءة البيانات المرسلة للخادم.', { status: 400 });
    }

    const chatId = update?.message?.chat?.id || update?.callback_query?.message?.chat?.id;

    try {
      if (update.callback_query) {
        const cb = update.callback_query;
        const tgId = cb.from.id;
        const messageId = cb.message.message_id;
        const data = cb.data;

        await tgCall(cfg, 'answerCallbackQuery', { callback_query_id: cb.id });

        if (data === 'edit_field_name') {
          await setState(cfg, tgId, 'EDIT_FULL_NAME', {});
          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: '✍️ اكتب **اسمك الثلاثي الجديد** بالكامل:',
            parse_mode: 'Markdown'
          });
          return new Response('OK');
        }

        if (data === 'edit_field_phone') {
          await setState(cfg, tgId, 'EDIT_PHONE', {});
          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: '📱 اكتب **رقم التليفون الجديد** (أرقام فقط، مثال: 01012345678):',
            parse_mode: 'Markdown'
          });
          return new Response('OK');
        }

        if (data === 'edit_field_year') {
          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: '🎓 اختر **الفرقة الدراسية الجديدة**:',
            parse_mode: 'Markdown',
            reply_markup: {
              inline_keyboard: [
                [
                  { text: 'الفرقة الأولى', callback_data: 'edit_year_1' },
                  { text: 'الفرقة الثانية', callback_data: 'edit_year_2' }
                ],
                [
                  { text: 'الفرقة الثالثة', callback_data: 'edit_year_3' },
                  { text: 'الفرقة الرابعة', callback_data: 'edit_year_4' }
                ]
              ]
            }
          });
          return new Response('OK');
        }

        if (data.startsWith('edit_year_')) {
          const newYear = data.replace('edit_year_', '');
          const updated = await sbFetch(cfg, `hp_users?telegram_id=eq.${tgId}&select=${USER_SELECT}`, {
            method: 'PATCH',
            body: JSON.stringify({ academic_year: newYear })
          });
          const u = updated && updated[0] ? updated[0] : null;
          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: `✅ تم تحديث الفرقة الدراسية إلى **الفرقة ${newYear}**.`,
            parse_mode: 'Markdown'
          });
          if (u) {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: 'تم تحديث بياناتك 👇',
              reply_markup: getMainKeyboard(u, tgId, cfg.ownerId)
            });
          }
          return new Response('OK');
        }

        if (data.startsWith('rnteam_pick_')) {
          const teamId = Number(data.replace('rnteam_pick_', ''));
          const rows = await sbFetch(cfg, `hp_teams?id=eq.${teamId}&limit=1`);
          const team = rows && rows[0] ? rows[0] : null;
          if (!team) return new Response('OK');

          await setState(cfg, tgId, 'RNTEAM_NEW_NAME', {
            department: team.department,
            oldTeamName: team.team_name,
            leaderId: team.leader_id || null
          });

          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text:
              `✏️ تعديل اسم التيم: **${team.team_name}** (${DEPARTMENTS[team.department] || team.department})\n\n` +
              `اكتب الآن **الاسم الجديد للتيم**:`,
            parse_mode: 'Markdown'
          });
          return new Response('OK');
        }

        if (data.startsWith('addid_year_')) {
          const state = await getState(cfg, tgId);
          if (!state || state.step !== 'ADD_BY_ID_YEAR') return new Response('OK');

          const academic_year = data.replace('addid_year_', '');
          await setState(cfg, tgId, 'ADD_BY_ID_DEPT', { ...state.data, academic_year });

          const inline_keyboard = Object.entries(DEPARTMENTS).map(([key, label]) => [
            { text: label, callback_data: `addid_dept_${key}` }
          ]);

          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: '🏢 اختر **التخصص** للعضو:',
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard }
          });
          return new Response('OK');
        }

        if (data.startsWith('addid_dept_')) {
          const state = await getState(cfg, tgId);
          if (!state || state.step !== 'ADD_BY_ID_DEPT') return new Response('OK');

          const department = data.replace('addid_dept_', '');
          await setState(cfg, tgId, 'ADD_BY_ID_ROLE', { ...state.data, department });

          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: `🏢 التخصص: **${DEPARTMENTS[department]}**\n\n🎖️ اختر **الرتبة** لتفعيله بها مباشرة:`,
            parse_mode: 'Markdown',
            reply_markup: {
              inline_keyboard: [
                [{ text: '✅ Member', callback_data: 'addid_role_member' }],
                [
                  { text: '⭐ Leader', callback_data: 'addid_role_leader' },
                  { text: '🛡️ Supervisor', callback_data: 'addid_role_supervisor' }
                ],
                [
                  { text: '👑 Head', callback_data: 'addid_role_head' },
                  { text: '⚙️ Admin', callback_data: 'addid_role_admin' }
                ]
              ]
            }
          });
          return new Response('OK');
        }

        if (data.startsWith('addid_role_')) {
          const state = await getState(cfg, tgId);
          if (!state || state.step !== 'ADD_BY_ID_ROLE') return new Response('OK');

          const role = data.replace('addid_role_', '');
          const { targetId, full_name, phone, academic_year, department } = state.data;

          if (role === 'leader' || role === 'supervisor') {
            await setState(cfg, tgId, 'ADD_BY_ID_TEAM', { ...state.data, role });
            await tgCall(cfg, 'editMessageText', {
              chat_id: chatId,
              message_id: messageId,
              text: `🎖️ الرتبة: **${ROLES_AR[role]}**\n\nاكتب الآن **اسم التيم** الخاص به:`,
              parse_mode: 'Markdown'
            });
            return new Response('OK');
          }

          await clearState(cfg, tgId);
          const deptHeadId = role === 'head' ? targetId : await findDeptHeadId(cfg, department);
          const teamName =
            role === 'head' ? `${department} Head` : role === 'admin' ? 'High Board' : 'Unassigned';

          const inserted = await sbFetch(cfg, `hp_users?select=${USER_SELECT}`, {
            method: 'POST',
            prefer: 'resolution=merge-duplicates,return=representation',
            body: JSON.stringify({
              telegram_id: targetId,
              username: '',
              full_name,
              phone,
              academic_year,
              department,
              team_name: teamName,
              head_id: deptHeadId,
              role,
              status: 'active',
              warnings_count: 0
            })
          });

          if (role === 'head') {
            await linkDepartmentToHead(cfg, department, targetId);
          }

          const u = inserted && inserted[0] ? inserted[0] : null;
          const adminUser = await getUser(cfg, tgId);

          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text:
              `✅ **تمت إضافة وتفعيل العضو بنجاح!**\n\n` +
              `• **الاسم:** ${full_name}\n` +
              `• **الـ ID:** \`${targetId}\`\n` +
              `• **التخصص:** ${DEPARTMENTS[department]}\n` +
              `• **الرتبة:** ${ROLES_AR[role]}`,
            parse_mode: 'Markdown'
          });

          if (u) {
            await tgSendSafe(cfg, {
              chat_id: targetId,
              text:
                `🎉 **أهلاً بك يا ${full_name} في Hult Prize BATU!**\n\n` +
                `تم تسجيلك وتفعيل حسابك بواسطة الإدارة:\n` +
                `• **التخصص:** ${DEPARTMENTS[department]}\n` +
                `• **الرتبة:** ${ROLES_AR[role]}\n\n` +
                `اضغط /start لفتح قائمتك مباشرة 👇`,
              parse_mode: 'Markdown',
              reply_markup: getMainKeyboard(u, targetId, cfg.ownerId)
            });
          } else if (adminUser) {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: 'تم الحفظ في قاعدة البيانات بنجاح.',
              reply_markup: getMainKeyboard(adminUser, tgId, cfg.ownerId)
            });
          }
          return new Response('OK');
        }

        if (data.startsWith('reg_year_')) {
          const state = await getState(cfg, tgId);
          if (!state || state.step !== 'ACADEMIC_YEAR') return new Response('OK');

          const year = data.replace('reg_year_', '');
          await setState(cfg, tgId, 'DEPARTMENT', { ...state.data, academic_year: year });

          const inline_keyboard = Object.entries(DEPARTMENTS).map(([key, label]) => [
            { text: label, callback_data: `reg_dept_${key}` }
          ]);

          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: '🏢 اختر **التخصص / اللجنة** التي انضممت إليها في Hult Prize BATU:',
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard }
          });
          return new Response('OK');
        }

        if (data.startsWith('reg_dept_')) {
          const state = await getState(cfg, tgId);
          if (!state || state.step !== 'DEPARTMENT') return new Response('OK');

          const department = data.replace('reg_dept_', '');
          const { full_name, phone, academic_year } = state.data;
          await clearState(cfg, tgId);

          const deptHeadId = await findDeptHeadId(cfg, department);

          const inserted = await sbFetch(cfg, `hp_users?select=${USER_SELECT}`, {
            method: 'POST',
            prefer: 'resolution=merge-duplicates,return=representation',
            body: JSON.stringify({
              telegram_id: tgId,
              username: cb.from.username || '',
              full_name,
              phone,
              academic_year,
              department,
              head_id: deptHeadId,
              role: 'member',
              status: 'pending',
              warnings_count: 0
            })
          });

          const newUser = inserted ? inserted[0] : null;

          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text:
              `✅ **تم تسجيل بياناتك بنجاح كـ Member!**\n\n` +
              `• **الاسم:** ${full_name}\n` +
              `• **التليفون:** \`${phone}\`\n` +
              `• **الفرقة:** ${academic_year}\n` +
              `• **التخصص:** ${DEPARTMENTS[department]}\n\n` +
              `⏳ حسابك الآن في انتظار التفعيل من الأونر أو الأدمن، وسيصلك إشعار فور التفعيل.`,
            parse_mode: 'Markdown'
          });

          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: 'القائمة السفلية جاهزة دائماً لطلب الـ ID أو تحديث الحالة 👇',
            reply_markup: getMainKeyboard(newUser, tgId, cfg.ownerId)
          });

          await notifyAdminsAndOwner(
            cfg,
            `🆕 **طلب تسجيل عضو جديد (Member):**\n\n` +
              `• **الاسم:** ${full_name}\n` +
              `• **التليفون:** \`${phone}\`\n` +
              `• **الفرقة:** ${academic_year}\n` +
              `• **التخصص:** ${DEPARTMENTS[department]}\n` +
              `• **الـ ID:** \`${tgId}\``,
            {
              inline_keyboard: [
                [{ text: '✅ تفعيل كـ Member', callback_data: `approve_${tgId}_member` }],
                [
                  { text: '⭐ Leader', callback_data: `promote_${tgId}_leader` },
                  { text: '🛡️ Supervisor', callback_data: `promote_${tgId}_supervisor` }
                ],
                [
                  { text: '👑 Head', callback_data: `promote_${tgId}_head` },
                  { text: '⚙️ Admin', callback_data: `promote_${tgId}_admin` }
                ],
                [{ text: '❌ رفض', callback_data: `reject_${tgId}` }]
              ]
            }
          );
          return new Response('OK');
        }

        if (data.startsWith('approve_') && data.endsWith('_member')) {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          const targetId = Number(data.split('_')[1]);
          const currentTarget = await getUser(cfg, targetId);
          const deptHeadId = currentTarget ? await findDeptHeadId(cfg, currentTarget.department) : null;

          const updated = await sbFetch(cfg, `hp_users?telegram_id=eq.${targetId}&select=${USER_SELECT}`, {
            method: 'PATCH',
            body: JSON.stringify({
              role: 'member',
              status: 'active',
              head_id: deptHeadId
            })
          });

          if (updated && updated[0]) {
            const u = updated[0];
            await tgCall(cfg, 'editMessageText', {
              chat_id: chatId,
              message_id: messageId,
              text: `✅ تم تفعيل **${u.full_name}** (\`${u.phone}\`) كـ **Member** في **${DEPARTMENTS[u.department]}**.`,
              parse_mode: 'Markdown'
            });

            await tgSendSafe(cfg, {
              chat_id: targetId,
              text:
                `🎉 **تم تفعيل حسابك في Hult Prize BATU!**\n` +
                `• **الرتبة:** عضو (Member)\n` +
                `• **التخصص:** ${DEPARTMENTS[u.department]}\n\n` +
                `تم تحديث القائمة بالأسفل 👇`,
              parse_mode: 'Markdown',
              reply_markup: getMainKeyboard(u, targetId, cfg.ownerId)
            });

            await notifyDepartmentHeads(
              cfg,
              u.department,
              `🆕 **عضو جديد مفعّل في تخصصك (${DEPARTMENTS[u.department]}):**\n• **الاسم:** ${u.full_name}\n• **التليفون:** \`${u.phone}\``,
              targetId
            );
          }
          return new Response('OK');
        }

        if (data.startsWith('promote_')) {
          const [admin, targetUser] = await Promise.all([
            getUser(cfg, tgId),
            getUser(cfg, Number(data.split('_')[1]))
          ]);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId) || !targetUser) return new Response('OK');

          const targetId = targetUser.telegram_id;
          const newRole = data.split('_')[2];

          if (newRole === 'head') {
            const updated = await sbFetch(cfg, `hp_users?telegram_id=eq.${targetId}&select=${USER_SELECT}`, {
              method: 'PATCH',
              body: JSON.stringify({
                role: 'head',
                team_name: `${targetUser.department} Head`,
                head_id: targetId,
                status: 'active'
              })
            });

            await linkDepartmentToHead(cfg, targetUser.department, targetId);

            if (updated && updated[0]) {
              const u = updated[0];
              await tgCall(cfg, 'editMessageText', {
                chat_id: chatId,
                message_id: messageId,
                text: `👑 تم تنصيب **${u.full_name}** (\`${u.phone}\`) كـ **هيد التخصص (${DEPARTMENTS[u.department]})**.`,
                parse_mode: 'Markdown'
              });

              await tgSendSafe(cfg, {
                chat_id: targetId,
                text:
                  `🎉 **مبروك يا ${u.full_name}!**\n\n` +
                  `تم تعيينك **هيد التخصص (Head)** لـ **${DEPARTMENTS[u.department]}**.\n` +
                  `تم فتح صلاحياتك في القائمة بالأسفل 👇`,
                parse_mode: 'Markdown',
                reply_markup: getMainKeyboard(u, targetId, cfg.ownerId)
              });

              const deptMembers = await sbFetch(
                cfg,
                `hp_users?department=eq.${encodeURIComponent(u.department)}&status=eq.active&telegram_id=neq.${targetId}&select=telegram_id`
              );
              await sendInBatches(
                cfg,
                (deptMembers || []).map(dm => dm.telegram_id),
                () => ({
                  text: `👑 تم تعيين **${u.full_name}** كـ **هيد تخصص ${DEPARTMENTS[u.department]}**.`,
                  parse_mode: 'Markdown'
                })
              );
            }
            return new Response('OK');
          }

          if (newRole === 'admin') {
            const updated = await sbFetch(cfg, `hp_users?telegram_id=eq.${targetId}&select=${USER_SELECT}`, {
              method: 'PATCH',
              body: JSON.stringify({ role: 'admin', team_name: 'High Board', status: 'active' })
            });

            if (updated && updated[0]) {
              const u = updated[0];
              await tgCall(cfg, 'editMessageText', {
                chat_id: chatId,
                message_id: messageId,
                text: `⚙️ تم تفعيل/ترقية **${u.full_name}** (\`${u.phone}\`) إلى **أدمن عام (Admin)**.`,
                parse_mode: 'Markdown'
              });

              await tgSendSafe(cfg, {
                chat_id: targetId,
                text:
                  `🎉 **مبروك يا ${u.full_name}!**\n\n` +
                  `تم ترقيتك لرتبة **أدمن عام (Admin)** في **Hult Prize BATU**.\n` +
                  `تم فتح صلاحيات الإدارة في القائمة بالأسفل 👇`,
                parse_mode: 'Markdown',
                reply_markup: getMainKeyboard(u, targetId, cfg.ownerId)
              });
            }
            return new Response('OK');
          }

          await setState(cfg, tgId, 'PROMOTE_TEAM_NAME', { targetId, newRole });
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: `اكتب الآن **اسم التيم** الذي سيتولاه **${targetUser.full_name}** كـ **${ROLES_AR[newRole]}**:`,
            parse_mode: 'Markdown'
          });
          return new Response('OK');
        }

        if (data.startsWith('reject_')) {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          const targetId = Number(data.replace('reject_', ''));
          await sbFetch(cfg, `hp_users?telegram_id=eq.${targetId}`, { method: 'DELETE', prefer: 'return=minimal' });
          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: `❌ تم رفض وحذف الطلب الخاص بالـ ID: \`${targetId}\`.`,
            parse_mode: 'Markdown'
          });
          return new Response('OK');
        }

        if (data.startsWith('warn_pick_')) {
          const [issuer, targetUser] = await Promise.all([
            getUser(cfg, tgId),
            getUser(cfg, Number(data.replace('warn_pick_', '')))
          ]);
          if (!canIssueWarnings(issuer, tgId, cfg.ownerId) || !targetUser) return new Response('OK');

          await setState(cfg, tgId, 'WARN_REASON', { targetId: targetUser.telegram_id });
          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text:
              `⚠️ تسجيل تحذير غياب لـ **${targetUser.full_name}** (التحذيرات الحالية: ${targetUser.warnings_count || 0} / 3)\n\n` +
              `اكتب الآن **سبب الغياب أو الملاحظة** (مثال: غياب عن الاجتماع الأسبوعي بدون عذر):`,
            parse_mode: 'Markdown'
          });
          return new Response('OK');
        }

        if (data.startsWith('whist_pick_')) {
          const [viewer, targetUser] = await Promise.all([
            getUser(cfg, tgId),
            getUser(cfg, Number(data.replace('whist_pick_', '')))
          ]);
          if (!canIssueWarnings(viewer, tgId, cfg.ownerId) || !targetUser) return new Response('OK');

          if (!isAdminOrOwner(viewer, tgId, cfg.ownerId) && viewer.department !== targetUser.department) {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: '⛔ غير مسموح لك بعرض سجل عضو خارج تخصصك.'
            });
            return new Response('OK');
          }

          if (viewer.role === 'leader' && viewer.team_name !== targetUser.team_name) {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: '⛔ غير مسموح لك بعرض سجل عضو خارج تيمك.'
            });
            return new Response('OK');
          }

          const warnings = await getWarningHistory(cfg, targetUser.telegram_id);
          await sendLongMessage(cfg, chatId, formatWarningHistory(targetUser, warnings));
          return new Response('OK');
        }

        if (data.startsWith('mgmt_pick_')) {
          const [admin, targetUser] = await Promise.all([
            getUser(cfg, tgId),
            getUser(cfg, Number(data.replace('mgmt_pick_', '')))
          ]);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId) || !targetUser) return new Response('OK');

          await showMemberManagementCard(cfg, chatId, targetUser);
          return new Response('OK');
        }

        if (data.startsWith('mgmt_move_')) {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          const targetId = Number(data.replace('mgmt_move_', ''));
          await setState(cfg, tgId, 'MGMT_MOVE_DEPT', { targetId });

          const inline_keyboard = Object.entries(DEPARTMENTS).map(([key, label]) => [
            { text: label, callback_data: `mgmt_movedept_${targetId}_${key}` }
          ]);

          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: '🚚 اختر **التخصص الجديد** لنقل العضو إليه:',
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard }
          });
          return new Response('OK');
        }

        if (data.startsWith('mgmt_movedept_')) {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          const parts = data.split('_');
          const targetId = Number(parts[2]);
          const newDept = parts[3];

          const teams =
            (await sbFetch(
              cfg,
              `hp_teams?department=eq.${encodeURIComponent(newDept)}&select=id,team_name&order=team_name.asc`
            )) || [];

          if (teams.length === 0) {
            await clearState(cfg, tgId);
            await tgCall(cfg, 'editMessageText', {
              chat_id: chatId,
              message_id: messageId,
              text:
                `⚠️ لا توجد تيمات مسجلة في تخصص **${DEPARTMENTS[newDept]}** حالياً.\n` +
                `لا يمكن نقل العضو إلا لتيم مسجل مسبقاً في النظام.`,
              parse_mode: 'Markdown'
            });
            return new Response('OK');
          }

          await setState(cfg, tgId, 'MGMT_MOVE_TEAM_PICK', { targetId, newDept });

          const inline_keyboard = teams.map(t => [
            {
              text: `📌 ${t.team_name}`,
              callback_data: `mgmt_moveteam_${targetId}_${t.id}`
            }
          ]);

          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: `🏢 التخصص الجديد: **${DEPARTMENTS[newDept]}**\n\nاختر **التيم المسجل** لنقل العضو إليه:`,
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard }
          });
          return new Response('OK');
        }

        if (data.startsWith('mgmt_moveteam_')) {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          const parts = data.split('_');
          const targetId = Number(parts[2]);
          const teamId = Number(parts[3]);
          await clearState(cfg, tgId);

          const rows = await sbFetch(
            cfg,
            `hp_teams?id=eq.${teamId}&select=id,department,team_name,leader_id,supervisor_id,head_id&limit=1`
          );
          const team = rows && rows[0] ? rows[0] : null;
          if (!team) {
            await tgCall(cfg, 'editMessageText', {
              chat_id: chatId,
              message_id: messageId,
              text: '⚠️ هذا التيم غير مسجل أو تم حذفه، لم يتم نقل العضو.'
            });
            return new Response('OK');
          }

          const resolvedHeadId = team.head_id || (await findDeptHeadId(cfg, team.department));

          const updated = await sbFetch(cfg, `hp_users?telegram_id=eq.${targetId}&select=${USER_SELECT}`, {
            method: 'PATCH',
            body: JSON.stringify({
              department: team.department,
              team_name: team.team_name,
              leader_id: team.leader_id || null,
              supervisor_id: team.supervisor_id || null,
              head_id: resolvedHeadId || null
            })
          });

          if (updated && updated[0]) {
            const u = updated[0];
            await tgCall(cfg, 'editMessageText', {
              chat_id: chatId,
              message_id: messageId,
              text:
                `✅ تم نقل **${u.full_name}** إلى **${DEPARTMENTS[team.department]}** — تيم **${team.team_name}**،\n` +
                `وتم ربطه تلقائياً بقيادة التيم المسجلة.`,
              parse_mode: 'Markdown'
            });
            await tgSendSafe(cfg, {
              chat_id: targetId,
              text: `🚚 تم نقلك إلى تخصص **${DEPARTMENTS[team.department]}** — تيم **${team.team_name}**.`,
              parse_mode: 'Markdown',
              reply_markup: getMainKeyboard(u, targetId, cfg.ownerId)
            });
          }
          return new Response('OK');
        }

        if (data.startsWith('mgmt_role_')) {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          const targetId = Number(data.replace('mgmt_role_', ''));
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: '🎖️ اختر **الرتبة الجديدة** للعضو:',
            parse_mode: 'Markdown',
            reply_markup: {
              inline_keyboard: [
                [{ text: '✅ Member', callback_data: `approve_${targetId}_member` }],
                [
                  { text: '⭐ Leader', callback_data: `promote_${targetId}_leader` },
                  { text: '🛡️ Supervisor', callback_data: `promote_${targetId}_supervisor` }
                ],
                [
                  { text: '👑 Head', callback_data: `promote_${targetId}_head` },
                  { text: '⚙️ Admin', callback_data: `promote_${targetId}_admin` }
                ]
              ]
            }
          });
          return new Response('OK');
        }

        if (data.startsWith('mgmt_resetwarn_')) {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          const targetId = Number(data.replace('mgmt_resetwarn_', ''));
          const updated = await sbFetch(cfg, `hp_users?telegram_id=eq.${targetId}&select=${USER_SELECT}`, {
            method: 'PATCH',
            body: JSON.stringify({ warnings_count: 0, status: 'active' })
          });

          if (updated && updated[0]) {
            const u = updated[0];
            await tgCall(cfg, 'editMessageText', {
              chat_id: chatId,
              message_id: messageId,
              text: `🔄 تم تصفير تحذيرات الغياب وإعادة تفعيل **${u.full_name}**.`,
              parse_mode: 'Markdown'
            });
            await tgSendSafe(cfg, {
              chat_id: targetId,
              text: '🔄 تم تصفير تحذيرات الغياب وإعادة تفعيل حسابك في Hult Prize BATU.',
              reply_markup: getMainKeyboard(u, targetId, cfg.ownerId)
            });
          }
          return new Response('OK');
        }

        if (data.startsWith('mgmt_suspend_')) {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          const targetId = Number(data.replace('mgmt_suspend_', ''));
          const updated = await sbFetch(cfg, `hp_users?telegram_id=eq.${targetId}&select=${USER_SELECT}`, {
            method: 'PATCH',
            body: JSON.stringify({ status: 'suspended' })
          });

          if (updated && updated[0]) {
            const u = updated[0];
            await tgCall(cfg, 'editMessageText', {
              chat_id: chatId,
              message_id: messageId,
              text: `⛔ تم استبعاد / إيقاف حساب **${u.full_name}** مؤقتاً.`,
              parse_mode: 'Markdown'
            });
            await tgSendSafe(cfg, {
              chat_id: targetId,
              text: '⛔ تم إيقاف/استبعاد حسابك في Hult Prize BATU. يرجى التواصل مع الإدارة.',
              reply_markup: getMainKeyboard(u, targetId, cfg.ownerId)
            });
          }
          return new Response('OK');
        }

        if (data.startsWith('mgmt_active_')) {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          const targetId = Number(data.replace('mgmt_active_', ''));
          const updated = await sbFetch(cfg, `hp_users?telegram_id=eq.${targetId}&select=${USER_SELECT}`, {
            method: 'PATCH',
            body: JSON.stringify({ status: 'active' })
          });

          if (updated && updated[0]) {
            const u = updated[0];
            await tgCall(cfg, 'editMessageText', {
              chat_id: chatId,
              message_id: messageId,
              text: `✅ تم إعادة تفعيل حساب **${u.full_name}**.`,
              parse_mode: 'Markdown'
            });
            await tgSendSafe(cfg, {
              chat_id: targetId,
              text: '✅ تم إعادة تفعيل حسابك في Hult Prize BATU، أهلاً بعودتك!',
              reply_markup: getMainKeyboard(u, targetId, cfg.ownerId)
            });
          }
          return new Response('OK');
        }

        if (data.startsWith('mgmt_delete_')) {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          const targetId = Number(data.replace('mgmt_delete_', ''));
          await sbFetch(cfg, `hp_users?telegram_id=eq.${targetId}`, { method: 'DELETE', prefer: 'return=minimal' });
          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: `🗑️ تم حذف العضو صاحب الـ ID \`${targetId}\` نهائياً من النظام.`,
            parse_mode: 'Markdown'
          });
          return new Response('OK');
        }

        if (data.startsWith('bcast_target_')) {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          const target = data.replace('bcast_target_', '');
          await setState(cfg, tgId, 'BCAST_MSG', { target });
          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: `📢 الهدف المحدد: **${target}**\n\nاكتب الآن **نص الإعلان** الذي تريد إرساله:`,
            parse_mode: 'Markdown'
          });
          return new Response('OK');
        }

        if (data === 'bcast_confirm') {
          const [admin, state] = await Promise.all([getUser(cfg, tgId), getState(cfg, tgId)]);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');
          if (!state || state.step !== 'BCAST_CONFIRM') return new Response('OK');

          const { target, messageText } = state.data;
          await clearState(cfg, tgId);

          let query = 'hp_users?status=eq.active&select=telegram_id';
          if (DEPARTMENTS[target]) {
            query += `&department=eq.${encodeURIComponent(target)}`;
          } else if (ROLES_AR[target]) {
            query += `&role=eq.${encodeURIComponent(target)}`;
          }

          const recipients = (await sbFetch(cfg, query)) || [];
          const sentCount = await sendInBatches(
            cfg,
            recipients.map(r => r.telegram_id),
            () => ({
              text: `📣 **إعلان رسمي — Hult Prize BATU**\n\n${messageText}`,
              parse_mode: 'Markdown'
            })
          );

          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: `✅ تم بث الإعلان بنجاح إلى **${sentCount}** من أصل **${recipients.length}** عضو.`,
            parse_mode: 'Markdown'
          });
          return new Response('OK');
        }

        if (data === 'bcast_cancel') {
          await clearState(cfg, tgId);
          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: '❌ تم إلغاء بث الإعلان.'
          });
          return new Response('OK');
        }

        if (data.startsWith('sl_start_')) {
          const parts = data.split('_');
          const dept = parts[2];
          const leaderId = Number(parts[3]);
          const [actor, leaderObj] = await Promise.all([getUser(cfg, tgId), getUser(cfg, leaderId)]);
          if (!canLinkTeams(actor, tgId, cfg.ownerId)) return new Response('OK');

          await setState(cfg, tgId, 'SL_TEAM_NAME', {
            department: dept,
            leaderId,
            leaderName: leaderObj ? leaderObj.full_name : String(leaderId)
          });

          await tgSendSafe(cfg, {
            chat_id: chatId,
            text:
              `🔗 **بدء الربط بالبحث لتيم الليدر: ${leaderObj ? leaderObj.full_name : leaderId}**\n` +
              `التخصص: **${DEPARTMENTS[dept]}**\n\n` +
              `اكتب الآن **اسم التيم** (مثال: Team 1 أو Alpha):`,
            parse_mode: 'Markdown'
          });
          return new Response('OK');
        }

        if (data.startsWith('sl_dept_')) {
          const actor = await getUser(cfg, tgId);
          if (!isAdminOrOwner(actor, tgId, cfg.ownerId)) return new Response('OK');

          const dept = data.replace('sl_dept_', '');
          await setState(cfg, tgId, 'SL_TEAM_NAME', { department: dept });
          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: `🏢 التخصص: **${DEPARTMENTS[dept]}**\n\nاكتب الآن **اسم التيم** المراد ربطه (مثال: Team 1):`,
            parse_mode: 'Markdown'
          });
          return new Response('OK');
        }

        if (data.startsWith('sl_pick_head_')) {
          const state = await getState(cfg, tgId);
          if (!state) return new Response('OK');

          const val = data.replace('sl_pick_head_', '');
          const headId = val === 'skip' ? null : Number(val);
          const [headObj, actor] = await Promise.all([
            headId ? getUser(cfg, headId) : Promise.resolve(null),
            getUser(cfg, tgId)
          ]);

          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: `✅ الهيد: **${headObj ? headObj.full_name : 'تخطي'}**`,
            parse_mode: 'Markdown'
          });

          if (actor && actor.role === 'supervisor' && !isAdminOrOwner(actor, tgId, cfg.ownerId)) {
            await setState(cfg, tgId, 'SL_SEARCH_LEADER', {
              ...state.data,
              headId,
              headName: headObj ? headObj.full_name : 'بدون تحديد',
              supervisorId: tgId,
              supervisorName: actor.full_name
            });
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text:
                `🛡️ المشرف: **${actor.full_name}** (أنت)\n\n` +
                `⭐ اكتب الآن **اسم الليدر (Team Leader)** للبحث عنه واختياره:`,
              parse_mode: 'Markdown'
            });
            return new Response('OK');
          }

          await setState(cfg, tgId, 'SL_SEARCH_SUP', {
            ...state.data,
            headId,
            headName: headObj ? headObj.full_name : 'بدون تحديد'
          });

          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: '🛡️ اكتب الآن **اسم المشرف (Supervisor)** للبحث عنه، أو اضغط تخطي:',
            parse_mode: 'Markdown',
            reply_markup: {
              inline_keyboard: [[{ text: '⏭️ تخطي المشرف', callback_data: 'sl_pick_sup_skip' }]]
            }
          });
          return new Response('OK');
        }

        if (data.startsWith('sl_pick_sup_')) {
          const state = await getState(cfg, tgId);
          if (!state) return new Response('OK');

          const val = data.replace('sl_pick_sup_', '');
          const supervisorId = val === 'skip' ? null : Number(val);
          const supObj = supervisorId ? await getUser(cfg, supervisorId) : null;

          const nextData = {
            ...state.data,
            supervisorId,
            supervisorName: supObj ? supObj.full_name : 'بدون مشرف'
          };

          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: `✅ المشرف: **${supObj ? supObj.full_name : 'بدون مشرف'}**`,
            parse_mode: 'Markdown'
          });

          if (nextData.leaderId) {
            await setState(cfg, tgId, 'SL_SEARCH_MEMBERS', { ...nextData, memberIds: [], memberNames: [] });
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text:
                `⭐ الليدر: **${nextData.leaderName}**\n\n` +
                `👥 اكتب الآن **أسماء الأعضاء (Members)** للبحث وربطهم بالتيم (كل اسم في سطر أو مفصولين بفاصلة):\n` +
                `وبعد ما تخلص اضغط **إنهاء وحفظ الربط** 👇`,
              parse_mode: 'Markdown',
              reply_markup: {
                inline_keyboard: [[{ text: '✅ إنهاء وحفظ الربط الآن', callback_data: 'sl_finish_now' }]]
              }
            });
          } else {
            await setState(cfg, tgId, 'SL_SEARCH_LEADER', nextData);
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: '⭐ اكتب الآن **اسم الليدر (Team Leader)** للبحث عنه واختياره:',
              parse_mode: 'Markdown'
            });
          }
          return new Response('OK');
        }

        if (data.startsWith('sl_pick_leader_')) {
          const state = await getState(cfg, tgId);
          if (!state) return new Response('OK');

          const leaderId = Number(data.replace('sl_pick_leader_', ''));
          const leaderObj = await getUser(cfg, leaderId);

          await setState(cfg, tgId, 'SL_SEARCH_MEMBERS', {
            ...state.data,
            leaderId,
            leaderName: leaderObj ? leaderObj.full_name : String(leaderId),
            memberIds: [],
            memberNames: []
          });

          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: `✅ الليدر: **${leaderObj ? leaderObj.full_name : leaderId}**`,
            parse_mode: 'Markdown'
          });

          await tgSendSafe(cfg, {
            chat_id: chatId,
            text:
              `👥 اكتب الآن **أسماء الأعضاء (Members)** للبحث عنهم وإضافتهم للتيم (كل اسم في سطر أو مفصولين بفاصلة):\n` +
              `وبعد ما تخلص اضغط **إنهاء وحفظ الربط** 👇`,
            parse_mode: 'Markdown',
            reply_markup: {
              inline_keyboard: [[{ text: '✅ إنهاء وحفظ الربط الآن', callback_data: 'sl_finish_now' }]]
            }
          });
          return new Response('OK');
        }

        if (data.startsWith('sl_pick_mem_')) {
          const state = await getState(cfg, tgId);
          if (!state || state.step !== 'SL_SEARCH_MEMBERS') return new Response('OK');

          const memId = Number(data.replace('sl_pick_mem_', ''));
          const memObj = await getUser(cfg, memId);
          const memberIds = Array.from(new Set([...(state.data.memberIds || []), memId]));
          const memberNames = Array.from(
            new Set([...(state.data.memberNames || []), memObj ? `${memObj.full_name} (${memObj.phone})` : String(memId)])
          );

          await setState(cfg, tgId, 'SL_SEARCH_MEMBERS', {
            ...state.data,
            memberIds,
            memberNames
          });

          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: `➕ تمت إضافة العضو: **${memObj ? `${memObj.full_name} (${memObj.phone})` : memId}** (إجمالي المحددين: ${memberIds.length})`,
            parse_mode: 'Markdown',
            reply_markup: {
              inline_keyboard: [[{ text: '✅ إنهاء وحفظ الربط الآن', callback_data: 'sl_finish_now' }]]
            }
          });
          return new Response('OK');
        }

        if (data === 'sl_finish_now') {
          const [state, actor] = await Promise.all([getState(cfg, tgId), getUser(cfg, tgId)]);
          if (!state) return new Response('OK');

          const {
            department,
            teamName,
            headId,
            headName,
            supervisorId,
            supervisorName,
            leaderId,
            leaderName,
            memberIds = [],
            memberNames = []
          } = state.data;

          await clearState(cfg, tgId);

          await syncTeamHierarchy(cfg, {
            department,
            teamName,
            leaderId: leaderId || null,
            supervisorId: supervisorId || null,
            headId: headId || null
          });

          if (headId) {
            await linkDepartmentToHead(cfg, department, headId);
          }

          if (memberIds.length > 0) {
            const idsList = memberIds.join(',');
            const updatedMems = await sbFetch(
              cfg,
              `hp_users?telegram_id=in.(${idsList})&select=${USER_SELECT}`,
              {
                method: 'PATCH',
                body: JSON.stringify({
                  department,
                  team_name: teamName,
                  role: 'member',
                  status: 'active',
                  leader_id: leaderId || null,
                  supervisor_id: supervisorId || null,
                  head_id: headId || null
                })
              }
            );

            const memMap = new Map((updatedMems || []).map(u => [u.telegram_id, u]));
            await sendInBatches(cfg, memberIds, mId => {
              const mu = memMap.get(mId);
              return {
                text:
                  `🔗 **تم ربطك وتفعيلك في تيمك على Hult Prize BATU!**\n\n` +
                  `• **التخصص:** ${DEPARTMENTS[department]}\n` +
                  `• **التيم:** ${teamName}\n` +
                  `• **الليدر:** ${leaderName || 'غير محدد'}\n` +
                  `• **المشرف:** ${supervisorName || 'غير محدد'}\n` +
                  `• **هيد التخصص:** ${headName || 'غير محدد'}`,
                parse_mode: 'Markdown',
                reply_markup: getMainKeyboard(mu, mId, cfg.ownerId)
              };
            });
          }

          if (leaderId) {
            const lUser = await getUser(cfg, leaderId);
            if (lUser) {
              await tgSendSafe(cfg, {
                chat_id: leaderId,
                text:
                  `✅ **تم ربط تشكيل تيمك بنجاح!**\n\n` +
                  `• **التيم:** ${teamName}\n` +
                  `• **التخصص:** ${DEPARTMENTS[department]}\n` +
                  `• **هيد التخصص:** ${headName || 'غير محدد'}\n` +
                  `• **المشرف:** ${supervisorName || 'غير محدد'}\n` +
                  `• **عدد الأعضاء المربوطين:** ${memberIds.length}`,
                parse_mode: 'Markdown',
                reply_markup: getMainKeyboard(lUser, leaderId, cfg.ownerId)
              });
            }
          }

          await notifyDepartmentHeads(
            cfg,
            department,
            `🔗 **تحديث هيكلة التيمات في تخصصك (${DEPARTMENTS[department]}):**\n` +
              `• **التيم:** ${teamName}\n` +
              `• **الليدر:** ${leaderName || 'غير محدد'}\n` +
              `• **المشرف:** ${supervisorName || 'غير محدد'}\n` +
              `• **الأعضاء المربوطون:** ${memberIds.length}`
          );

          if (actor && actor.role === 'supervisor' && !isAdminOrOwner(actor, tgId, cfg.ownerId)) {
            await notifyAdminsAndOwner(
              cfg,
              `🛡️ **ربط تيم نفّذه المشرف: ${actor.full_name} (\`${actor.phone}\`)**\n\n` +
                `• **التخصص:** ${DEPARTMENTS[department]}\n` +
                `• **التيم:** ${teamName}\n` +
                `• **الهيد:** ${headName || 'غير محدد'}\n` +
                `• **الليدر:** ${leaderName || 'غير محدد'}\n` +
                `• **الأعضاء (${memberNames.length}):** ${memberNames.length ? memberNames.join('، ') : 'لا يوجد'}`
            );
          }

          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text:
              `🎉 **تم حفظ الربط الهيكلي بنجاح!**\n\n` +
              `• **التخصص:** ${DEPARTMENTS[department]}\n` +
              `• **التيم:** ${teamName}\n` +
              `• **الهيد:** ${headName || 'غير محدد'}\n` +
              `• **المشرف:** ${supervisorName || 'غير محدد'}\n` +
              `• **الليدر:** ${leaderName || 'غير محدد'}\n` +
              `• **الأعضاء (${memberNames.length}):** ${memberNames.length ? memberNames.join('، ') : 'لا يوجد'}`,
            parse_mode: 'Markdown'
          });
          return new Response('OK');
        }

        return new Response('OK');
      }

      if (update.message && update.message.text) {
        const msg = update.message;
        const tgId = msg.from.id;
        const text = msg.text.trim();

        if (text === '/backup' && cfg.ownerId && tgId === cfg.ownerId) {
          const result = await sendBackupDocument(cfg);
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text:
              result && result.ok
                ? `✅ تم إرسال النسخة الاحتياطية بنجاح إلى القناة (${cfg.backupChannelId || cfg.ownerId}).`
                : '⚠️ تعذر إرسال ملف النسخة الاحتياطية، تأكد من إضافة البوت كمشرف في القناة وصحة المعرف.'
          });
          return new Response('OK');
        }

        if (text === '/start') {
          await clearState(cfg, tgId);
          let user = await getUser(cfg, tgId);

          if (!user && cfg.ownerId && tgId === cfg.ownerId) {
            const inserted = await sbFetch(cfg, `hp_users?select=${USER_SELECT}`, {
              method: 'POST',
              body: JSON.stringify({
                telegram_id: tgId,
                username: msg.from.username || '',
                full_name: msg.from.first_name || 'Owner',
                phone: '00000000000',
                academic_year: '1',
                department: 'Startups',
                team_name: 'High Board',
                role: 'owner',
                status: 'active',
                warnings_count: 0
              })
            });
            user = inserted ? inserted[0] : null;
          }

          if (user) {
            if (user.status === 'suspended') {
              await tgSendSafe(cfg, {
                chat_id: chatId,
                text: '⛔ تم إيقاف/استبعاد حسابك في Hult Prize BATU. تواصل مع الإدارة في حال وجود عذر.',
                reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
              });
              return new Response('OK');
            }
            if (user.status === 'pending') {
              await tgSendSafe(cfg, {
                chat_id: chatId,
                text:
                  `أهلاً بك يا **${user.full_name}** 👋\n` +
                  `حسابك مسجل كـ **Member** في تخصص **${DEPARTMENTS[user.department] || user.department}** وفي انتظار تفعيل الإدارة.\n\n` +
                  `اضغط على زرار **🆔 الحصول على الـ ID الخاص بي** بالأسفل لإرساله للإدارة 👇`,
                parse_mode: 'Markdown',
                reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
              });
              return new Response('OK');
            }

            await tgSendSafe(cfg, {
              chat_id: chatId,
              text:
                `أهلاً بك في **Hult Prize BATU** 🚀\n` +
                `• **الاسم:** ${user.full_name}\n` +
                `• **التخصص:** ${DEPARTMENTS[user.department] || user.department}\n` +
                `• **الرتبة:** ${ROLES_AR[user.role]}\n` +
                `• **التيم:** ${user.team_name}`,
              parse_mode: 'Markdown',
              reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
            });
            return new Response('OK');
          }

          await setState(cfg, tgId, 'FULL_NAME', {});
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text:
              'أهلاً بك في بوت **Hult Prize BATU** 🚀💜\n' +
              'لإتمام تسجيلك في التيم، من فضلك اكتب **اسمك الثلاثي** بالكامل:',
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(null, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (text === '🆔 الحصول على الـ ID الخاص بي' || text === '/id') {
          const user = await getUser(cfg, tgId);
          const statusText = !user
            ? 'قيد التسجيل أو غير مسجل بعد'
            : user.status === 'active'
            ? `مفعّل ✅ (${ROLES_AR[user.role]})`
            : user.status === 'suspended'
            ? 'موقوف / مستبعد ⛔'
            : 'في انتظار التفعيل ⏳';

          await tgSendSafe(cfg, {
            chat_id: chatId,
            text:
              `🆔 **الـ ID الخاص بك (اضغط عليه للنسخ):**\n` +
              `\`${tgId}\`\n\n` +
              `• **اليوزر:** ${msg.from.username ? '@' + msg.from.username : 'لا يوجد'}\n` +
              `• **الحالة:** ${statusText}`,
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (text === '🔄 تحديث حالة الحساب') {
          const user = await getUser(cfg, tgId);
          if (!user) {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: 'لم يكتمل تسجيلك بعد. أرسل اسمك الثلاثي أو اضغط /start للبدء.',
              reply_markup: getMainKeyboard(null, tgId, cfg.ownerId)
            });
            return new Response('OK');
          }
          if (user.status === 'active') {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: `✅ تم تفعيل حسابك بنجاح!\nالرتبة: **${ROLES_AR[user.role]}**\nالتخصص: **${DEPARTMENTS[user.department]}**`,
              parse_mode: 'Markdown',
              reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
            });
          } else if (user.status === 'suspended') {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: '⛔ حسابك موقوف/مستبعد حالياً، تواصل مع الإدارة.',
              reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
            });
          } else {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: '⏳ حسابك ما زال في انتظار تفعيل الأدمن أو الأونر.',
              reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
            });
          }
          return new Response('OK');
        }

        if (text === '🔁 إعادة طلب تسجيل') {
          const user = await getUser(cfg, tgId);
          if (user && user.status === 'active') {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: '✅ حسابك مفعّل بالفعل في Hult Prize BATU، لا تحتاج لإعادة التسجيل.',
              reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
            });
            return new Response('OK');
          }

          await setState(cfg, tgId, 'FULL_NAME', {});
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text:
              '🔁 **إعادة طلب تسجيل جديد — Hult Prize BATU**\n\n' +
              'من فضلك اكتب **اسمك الثلاثي** بالكامل للبدء من جديد:',
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (text === '📩 إرسال شكوى أو اقتراح') {
          const user = await getUser(cfg, tgId);
          if (!user || user.status !== 'active') {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: '⚠️ هذه الميزة متاحة للأعضاء المفعّلين فقط. يمكنك استخدام زر **🔁 إعادة طلب تسجيل** أو **🔄 تحديث حالة الحساب**.',
              parse_mode: 'Markdown',
              reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
            });
            return new Response('OK');
          }

          await setState(cfg, tgId, 'SEND_COMPLAINT', {});
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text:
              '📩 **إرسال شكوى أو اقتراح للإدارة**\n\n' +
              'اكتب الآن نص الشكوى أو المقترح بوضوح في رسالة واحدة، وسيتم إرساله مباشرة للأونر والأدمن:',
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (text === '👤 بياناتي ورتبتي') {
          const user = await getUser(cfg, tgId);
          if (!user || user.status !== 'active') return new Response('OK');

          const [h, s, l] = await Promise.all([
            user.head_id ? getUser(cfg, user.head_id) : Promise.resolve(null),
            user.supervisor_id ? getUser(cfg, user.supervisor_id) : Promise.resolve(null),
            user.leader_id ? getUser(cfg, user.leader_id) : Promise.resolve(null)
          ]);

          const headName = h ? `${h.full_name} - \`${h.phone}\`` : 'غير محدد';
          const supName = s ? `${s.full_name} - \`${s.phone}\`` : 'غير محدد';
          const leaderName = l ? `${l.full_name} - \`${l.phone}\`` : 'غير محدد';

          await tgSendSafe(cfg, {
            chat_id: chatId,
            text:
              `📋 **بطاقة العضوية - Hult Prize BATU**\n\n` +
              `• **الاسم:** ${user.full_name}\n` +
              `• **التليفون:** \`${user.phone}\`\n` +
              `• **الفرقة:** الفرقة ${user.academic_year}\n` +
              `• **التخصص:** ${DEPARTMENTS[user.department]}\n` +
              `• **التيم:** ${user.team_name}\n` +
              `• **الليدر:** ${leaderName}\n` +
              `• **المشرف:** ${supName}\n` +
              `• **هيد التخصص:** ${headName}\n` +
              `• **الرتبة:** ${ROLES_AR[user.role]}\n` +
              `• **تحذيرات الغياب:** ${user.warnings_count || 0} / 3\n` +
              `• **الـ ID:** \`${user.telegram_id}\``,
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (text === '✏️ تعديل بياناتي') {
          const user = await getUser(cfg, tgId);
          if (!user || user.status !== 'active') return new Response('OK');

          await tgSendSafe(cfg, {
            chat_id: chatId,
            text:
              `✏️ **تعديل بياناتك الشخصية**\n\n` +
              `• **الاسم الحالي:** ${user.full_name}\n` +
              `• **التليفون الحالي:** \`${user.phone}\`\n` +
              `• **الفرقة الحالية:** الفرقة ${user.academic_year}\n\n` +
              `اختر البيان الذي تريد تعديله:`,
            parse_mode: 'Markdown',
            reply_markup: {
              inline_keyboard: [
                [{ text: '👤 الاسم الثلاثي', callback_data: 'edit_field_name' }],
                [{ text: '📱 رقم التليفون', callback_data: 'edit_field_phone' }],
                [{ text: '🎓 الفرقة الدراسية', callback_data: 'edit_field_year' }]
              ]
            }
          });
          return new Response('OK');
        }

        if (text === '✏️ تعديل اسم تيمي') {
          const leader = await getUser(cfg, tgId);
          if (!leader || leader.status !== 'active' || leader.role !== 'leader') return new Response('OK');

          await setState(cfg, tgId, 'RNTEAM_NEW_NAME', {
            department: leader.department,
            oldTeamName: leader.team_name,
            leaderId: tgId
          });

          await tgSendSafe(cfg, {
            chat_id: chatId,
            text:
              `✏️ **تعديل اسم تيمك**\n` +
              `• **الاسم الحالي للتيم:** ${leader.team_name}\n\n` +
              `اكتب الآن **الاسم الجديد للتيم** (سيتم تحديثه تلقائياً عند كل أعضاء تيمك):`,
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(leader, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (text === '✏️ تعديل اسم تيم') {
          const actor = await getUser(cfg, tgId);
          if (!actor || actor.status !== 'active' || !['supervisor', 'head', 'admin', 'owner'].includes(actor.role)) {
            return new Response('OK');
          }

          let query = 'hp_teams?select=id,department,team_name,leader_id,supervisor_id';
          if (actor.role === 'supervisor') {
            query += `&department=eq.${encodeURIComponent(actor.department)}&supervisor_id=eq.${tgId}`;
          } else if (actor.role === 'head') {
            query += `&department=eq.${encodeURIComponent(actor.department)}`;
          }

          const teams = (await sbFetch(cfg, `${query}&order=department.asc,team_name.asc`)) || [];
          if (teams.length === 0) {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: '⚠️ لا توجد تيمات مسجلة في نطاق صلاحياتك لتعديل اسمها.',
              reply_markup: getMainKeyboard(actor, tgId, cfg.ownerId)
            });
            return new Response('OK');
          }

          const inline_keyboard = teams.map(t => [
            {
              text: `${t.team_name} (${t.department})`,
              callback_data: `rnteam_pick_${t.id}`
            }
          ]);

          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: '✏️ اختر **التيم** الذي تريد تعديل اسمه:',
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard }
          });
          return new Response('OK');
        }

        if (text === '➕ إضافة عضو بالـ ID') {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          await setState(cfg, tgId, 'ADD_BY_ID_ASK_ID', {});
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: '➕ **إضافة وتفعيل عضو جديد بالـ ID**\n\nأرسل الآن **الـ Telegram ID** الخاص بالعضو:',
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(admin, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (text === '⚠️ تحذير غياب') {
          const issuer = await getUser(cfg, tgId);
          if (!canIssueWarnings(issuer, tgId, cfg.ownerId)) return new Response('OK');

          await setState(cfg, tgId, 'WARN_SEARCH_USER', {});
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: '⚠️ **تسجيل تحذير غياب**\n\nاكتب **اسم العضو** للبحث عنه واختياره:',
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(issuer, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (text === '📜 سجل التحذيرات') {
          const viewer = await getUser(cfg, tgId);
          if (!canIssueWarnings(viewer, tgId, cfg.ownerId)) return new Response('OK');

          await setState(cfg, tgId, 'WHIST_SEARCH_USER', {});
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: '📜 **عرض سجل تحذيرات الغياب**\n\nاكتب **اسم العضو** للبحث عنه:',
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(viewer, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (text === '📤 إرسال تشكيل تيمي للإدارة') {
          const user = await getUser(cfg, tgId);
          if (!user || user.status !== 'active' || user.role !== 'leader') return new Response('OK');

          await setState(cfg, tgId, 'LEADER_SEND_ROSTER', {});
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text:
              `📤 **إرسال تشكيل تيمك (${user.team_name} - ${DEPARTMENTS[user.department]}) للإدارة**\n\n` +
              `اكتب في رسالة واحدة:\n` +
              `1. **اسم الهيد (Head)**\n` +
              `2. **اسم المشرف (Supervisor)** إن وجد\n` +
              `3. **أسماء أعضاء التيم (Members)**\n\n` +
              `وسيتم إرسالها فوراً للأونر والأدمن لربطهم بالنظام 👇`,
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (text === '🔗 ربط تيم في تخصصي') {
          const sup = await getUser(cfg, tgId);
          if (!sup || sup.status !== 'active' || sup.role !== 'supervisor') return new Response('OK');

          await setState(cfg, tgId, 'SL_TEAM_NAME', {
            department: sup.department,
            supervisorId: tgId,
            supervisorName: sup.full_name
          });

          await tgSendSafe(cfg, {
            chat_id: chatId,
            text:
              `🔗 **ربط تيم جديد في تخصصك (${DEPARTMENTS[sup.department]})**\n\n` +
              `اكتب الآن **اسم التيم** الذي تشرف عليه (مثال: Team 1 أو Alpha):`,
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(sup, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (text === '🔍 ربط بالاسم والبحث') {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          const inline_keyboard = Object.entries(DEPARTMENTS).map(([key, label]) => [
            { text: label, callback_data: `sl_dept_${key}` }
          ]);

          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: '🔍 **الربط الهيكلي بالاسم والبحث**\n\nاختر **التخصص** أولاً:',
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard }
          });
          return new Response('OK');
        }

        if (text === '🛠️ إدارة عضو / تيم') {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          await setState(cfg, tgId, 'MGMT_SEARCH_USER', {});
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: '🛠️ **إدارة عضو أو تيم**\n\nاكتب **اسم العضو** للبحث عنه، أو أرسل **الـ Telegram ID** الخاص به:',
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(admin, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (text === '📢 بث إعلان موجّه') {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          const inline_keyboard = [
            [{ text: '🌐 كل أعضاء Hult Prize BATU', callback_data: 'bcast_target_ALL' }],
            ...Object.entries(DEPARTMENTS).map(([key, label]) => [
              { text: label, callback_data: `bcast_target_${key}` }
            ]),
            [
              { text: '⭐ الليدرز فقط', callback_data: 'bcast_target_leader' },
              { text: '🛡️ المشرفون فقط', callback_data: 'bcast_target_supervisor' }
            ],
            [{ text: '👑 رؤساء التخصصات (Heads)', callback_data: 'bcast_target_head' }]
          ];

          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: '📢 **بث إعلان موجّه**\n\nاختر الفئة المستهدفة للإعلان:',
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard }
          });
          return new Response('OK');
        }

        if (text === '📌 ملخص التيمات') {
          const user = await getUser(cfg, tgId);
          if (!canViewDepartmentOverview(user, tgId, cfg.ownerId)) return new Response('OK');

          const [allUsers, allTeams] = await Promise.all([
            sbFetch(cfg, 'hp_users?status=eq.active&select=department,team_name,role'),
            sbFetch(cfg, 'hp_teams?select=department,team_name,leader_id,supervisor_id')
          ]);

          const targetDepts = isAdminOrOwner(user, tgId, cfg.ownerId)
            ? Object.keys(DEPARTMENTS)
            : [user.department];

          const sections = targetDepts.map(dept => {
            const deptTeams = (allTeams || []).filter(t => t.department === dept);
            const deptUsers = (allUsers || []).filter(u => u.department === dept);
            const hasHead = deptUsers.some(u => u.role === 'head');

            if (deptTeams.length === 0) {
              return `• **${DEPARTMENTS[dept]}** (${hasHead ? '👑 هيد موجود' : '⚠️ بدون هيد'}): لا توجد تيمات مسجلة بعد.`;
            }

            const tLines = deptTeams.map(t => {
              const tMembers = deptUsers.filter(u => u.team_name === t.team_name && u.role === 'member');
              const hasLeader = Boolean(t.leader_id);
              const hasSup = Boolean(t.supervisor_id);
              const statusBadges = [
                hasLeader ? '⭐ ليدر' : '⚠️ ناقص ليدر',
                hasSup ? '🛡️ مشرف' : 'بدون مشرف',
                `👥 ${tMembers.length} عضو`
              ].join(' | ');
              return `  - **${t.team_name}**: ${statusBadges}`;
            });

            return `• **${DEPARTMENTS[dept]}** (${hasHead ? '👑 هيد موجود' : '⚠️ بدون هيد'}):\n${tLines.join('\n')}`;
          });

          await sendLongMessage(
            cfg,
            chatId,
            `📌 **ملخص التيمات والالتزام:**\n\n${sections.join('\n\n')}`,
            getMainKeyboard(user, tgId, cfg.ownerId)
          );
          return new Response('OK');
        }

        if (text === '👥 عرض نطاق فريقي') {
          const user = await getUser(cfg, tgId);
          if (!user || user.status !== 'active') return new Response('OK');

          const members = await getScopedUsers(cfg, user, tgId);
          if (members.length === 0) {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: 'لا يوجد أعضاء مسجلون في نطاقك حالياً.',
              reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
            });
            return new Response('OK');
          }

          const list = members
            .map(
              (m, i) =>
                `${i + 1}. **${m.full_name}**\n` +
                `   • ${ROLES_AR[m.role]} | ${DEPARTMENTS[m.department] || m.department} (${m.team_name})\n` +
                `   • الفرقة ${m.academic_year} | تحذيرات: ${m.warnings_count || 0}/3 | 📞 \`${m.phone}\``
            )
            .join('\n');

          await sendLongMessage(
            cfg,
            chatId,
            `👥 **الأعضاء في نطاق صلاحياتك (${members.length}):**\n\n${list}`,
            getMainKeyboard(user, tgId, cfg.ownerId)
          );
          return new Response('OK');
        }

        if (text === '📞 دليل الأرقام') {
          const user = await getUser(cfg, tgId);
          if (!user || user.status !== 'active') return new Response('OK');

          const members = await getScopedUsers(cfg, user, tgId);
          if (members.length === 0) {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: 'لا توجد أرقام مسجلة في نطاقك حالياً.',
              reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
            });
            return new Response('OK');
          }

          const lines = members.map(
            (m, i) => `${i + 1}. **${m.full_name}** (${m.role} - ${m.team_name}): \`${m.phone}\``
          );

          await sendLongMessage(
            cfg,
            chatId,
            `📞 **دليل أرقام الأعضاء (${members.length}) — اضغط على الرقم للنسخ:**\n\n${lines.join('\n')}`,
            getMainKeyboard(user, tgId, cfg.ownerId)
          );
          return new Response('OK');
        }

        if (text === '🏢 هيكلة تخصصي') {
          const user = await getUser(cfg, tgId);
          if (!canViewDepartmentOverview(user, tgId, cfg.ownerId)) return new Response('OK');

          const dept = user.department;
          const [deptUsers, deptTeams] = await Promise.all([
            sbFetch(cfg, `hp_users?department=eq.${encodeURIComponent(dept)}&status=eq.active&select=${USER_SELECT}`),
            sbFetch(cfg, `hp_teams?department=eq.${encodeURIComponent(dept)}&select=department,team_name,leader_id,supervisor_id`)
          ]);

          const heads = (deptUsers || []).filter(u => u.role === 'head');
          const sups = (deptUsers || []).filter(u => u.role === 'supervisor');
          const leaders = (deptUsers || []).filter(u => u.role === 'leader');
          const members = (deptUsers || []).filter(u => u.role === 'member');

          const headText = heads.length
            ? heads.map(h => `${h.full_name} - \`${h.phone}\``).join('، ')
            : 'لم يُعيّن بعد';
          const supText = sups.length
            ? sups.map(s => `${s.full_name} [${s.team_name}] - \`${s.phone}\``).join('\n  ')
            : 'لا يوجد';
          const leaderText = leaders.length
            ? leaders.map(l => `${l.full_name} [${l.team_name}] - \`${l.phone}\``).join('\n  ')
            : 'لا يوجد';

          const teamsLines = (deptTeams || []).map(t => {
            const teamMembers = members.filter(m => m.team_name === t.team_name);
            const lObj = leaders.find(l => l.telegram_id === t.leader_id);
            const mNames = teamMembers.map(m => `${m.full_name} - \`${m.phone}\``).join('\n    - ');
            return (
              `• **${t.team_name}** | الليدر: ${lObj ? `${lObj.full_name} - \`${lObj.phone}\`` : 'غير محدد'}\n` +
              `  الأعضاء (${teamMembers.length}):\n    - ${mNames || 'لا يوجد'}`
            );
          });

          await sendLongMessage(
            cfg,
            chatId,
            `🏢 **هيكلة تخصص ${DEPARTMENTS[dept]}**\n\n` +
              `👑 **هيد التخصص:** ${headText}\n` +
              `🛡️ **المشرفون:**\n  ${supText}\n` +
              `⭐ **الليدرز:**\n  ${leaderText}\n\n` +
              `📌 **التيمات المسجلة:**\n${teamsLines.length ? teamsLines.join('\n\n') : 'لا توجد تيمات مسجلة بعد'}`,
            getMainKeyboard(user, tgId, cfg.ownerId)
          );
          return new Response('OK');
        }

        if (text === '⏳ طلبات الانتظار') {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          const pendingUsers = await sbFetch(cfg, `hp_users?status=eq.pending&select=${USER_SELECT}&limit=10`);
          if (!pendingUsers || pendingUsers.length === 0) {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: '✅ لا توجد طلبات معلّقة حالياً.',
              reply_markup: getMainKeyboard(admin, tgId, cfg.ownerId)
            });
            return new Response('OK');
          }

          for (const u of pendingUsers) {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text:
                `🆕 **طلب انضمام جديد:**\n` +
                `• **الاسم:** ${u.full_name}\n` +
                `• **التليفون:** \`${u.phone}\`\n` +
                `• **الفرقة:** ${u.academic_year}\n` +
                `• **التخصص:** ${DEPARTMENTS[u.department]}\n` +
                `• **الـ ID:** \`${u.telegram_id}\``,
              parse_mode: 'Markdown',
              reply_markup: {
                inline_keyboard: [
                  [{ text: '✅ تفعيل كـ Member', callback_data: `approve_${u.telegram_id}_member` }],
                  [
                    { text: '⭐ Leader', callback_data: `promote_${u.telegram_id}_leader` },
                    { text: '🛡️ Supervisor', callback_data: `promote_${u.telegram_id}_supervisor` }
                  ],
                  [
                    { text: '👑 Head', callback_data: `promote_${u.telegram_id}_head` },
                    { text: '⚙️ Admin', callback_data: `promote_${u.telegram_id}_admin` }
                  ],
                  [{ text: '❌ رفض / حذف', callback_data: `reject_${u.telegram_id}` }]
                ]
              }
            });
          }
          return new Response('OK');
        }

        if (text === '⚡ تفعيل / ترقية بالـ ID') {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          await setState(cfg, tgId, 'PROMOTE_ASK_ID', {});
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: 'أرسل الآن **الـ Telegram ID** الخاص بالعضو المراد تفعيله أو ترقيته:',
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(admin, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (text === '📊 إحصائيات التخصصات') {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          const all = await sbFetch(cfg, 'hp_users?select=department,status,role');
          if (!all) return new Response('OK');

          const lines = Object.keys(DEPARTMENTS).map(dept => {
            const activeCount = all.filter(u => u.department === dept && u.status === 'active').length;
            const pendingCount = all.filter(u => u.department === dept && u.status === 'pending').length;
            const suspendedCount = all.filter(u => u.department === dept && u.status === 'suspended').length;
            const hasHead = all.some(u => u.department === dept && u.role === 'head' && u.status === 'active') ? '👑 هيد مفعّل' : 'بدون هيد';
            return `• **${DEPARTMENTS[dept]}**: ${activeCount} مفعّل | ${pendingCount} انتظار | ${suspendedCount} مستبعد | ${hasHead}`;
          });

          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: `📊 **إحصائيات التخصصات في Hult Prize BATU:**\n\n${lines.join('\n')}`,
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(admin, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        const [state, currentUser] = await Promise.all([getState(cfg, tgId), getUser(cfg, tgId)]);
        if (!state) {
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: 'اختر من القائمة بالأسفل أو اضغط /start للبدء 👇',
            reply_markup: getMainKeyboard(currentUser, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (state.step === 'SEND_COMPLAINT') {
          await clearState(cfg, tgId);
          const sender = currentUser || (await getUser(cfg, tgId));

          await notifyAdminsAndOwner(
            cfg,
            `📩 **شكوى / مقترح جديد من عضو:**\n\n` +
              `• **الاسم:** ${sender ? sender.full_name : msg.from.first_name || 'غير معروف'}\n` +
              `• **التليفون:** \`${sender ? sender.phone : 'غير مسجل'}\`\n` +
              `• **التخصص:** ${sender && DEPARTMENTS[sender.department] ? DEPARTMENTS[sender.department] : sender?.department || 'غير محدد'}\n` +
              `• **التيم:** ${sender ? sender.team_name : 'غير محدد'}\n` +
              `• **الـ ID:** \`${tgId}\`\n\n` +
              `📝 **النص:**\n${text}`,
            {
              inline_keyboard: [
                [{ text: '🛠️ فتح إدارة العضو', callback_data: `mgmt_pick_${tgId}` }]
              ]
            }
          );

          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: '✅ تم إرسال شكواك/مقترحك إلى الإدارة بنجاح، وسيتم مراجعته.',
            reply_markup: getMainKeyboard(sender, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (state.step === 'ADD_BY_ID_ASK_ID') {
          const targetId = Number(text);
          if (!targetId) {
            await tgSendSafe(cfg, { chat_id: chatId, text: '⚠️ أرسل رقم Telegram ID صحيح (أرقام فقط):' });
            return new Response('OK');
          }

          const existing = await getUser(cfg, targetId);
          if (existing) {
            await clearState(cfg, tgId);
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text:
                `ℹ️ **هذا الـ ID مسجل بالفعل في النظام:**\n` +
                `• **الاسم:** ${existing.full_name}\n` +
                `• **التليفون:** \`${existing.phone}\`\n` +
                `• **التخصص:** ${DEPARTMENTS[existing.department] || existing.department}\n` +
                `• **الرتبة:** ${ROLES_AR[existing.role]} (${existing.status})\n\n` +
                `اختر إجراءً مباشراً له:`,
              parse_mode: 'Markdown',
              reply_markup: {
                inline_keyboard: [
                  [{ text: '✅ تفعيل كـ Member', callback_data: `approve_${targetId}_member` }],
                  [
                    { text: '⭐ Leader', callback_data: `promote_${targetId}_leader` },
                    { text: '🛡️ Supervisor', callback_data: `promote_${targetId}_supervisor` }
                  ],
                  [
                    { text: '👑 Head', callback_data: `promote_${targetId}_head` },
                    { text: '⚙️ Admin', callback_data: `promote_${targetId}_admin` }
                  ]
                ]
              }
            });
            return new Response('OK');
          }

          await setState(cfg, tgId, 'ADD_BY_ID_NAME', { targetId });
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: `🆔 الـ ID: \`${targetId}\`\n\n✍️ اكتب الآن **الاسم الثلاثي** للعضو:`,
            parse_mode: 'Markdown'
          });
          return new Response('OK');
        }

        if (state.step === 'ADD_BY_ID_NAME') {
          const parts = text.split(/\s+/).filter(Boolean);
          if (parts.length < 2) {
            await tgSendSafe(cfg, { chat_id: chatId, text: '⚠️ اكتب الاسم الثلاثي بشكل صحيح:' });
            return new Response('OK');
          }
          await setState(cfg, tgId, 'ADD_BY_ID_PHONE', { ...state.data, full_name: text });
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: '📱 اكتب الآن **رقم تليفون العضو** (مثال: 01012345678):',
            parse_mode: 'Markdown'
          });
          return new Response('OK');
        }

        if (state.step === 'ADD_BY_ID_PHONE') {
          if (!/^[0-9+]{10,15}$/.test(text)) {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: '⚠️ رقم التليفون غير صحيح، اكتب الرقم بالأرقام فقط (مثال: 01012345678):'
            });
            return new Response('OK');
          }
          await setState(cfg, tgId, 'ADD_BY_ID_YEAR', { ...state.data, phone: text });
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: '🎓 اختر **الفرقة الدراسية** للعضو:',
            parse_mode: 'Markdown',
            reply_markup: {
              inline_keyboard: [
                [
                  { text: 'الفرقة الأولى', callback_data: 'addid_year_1' },
                  { text: 'الفرقة الثانية', callback_data: 'addid_year_2' }
                ],
                [
                  { text: 'الفرقة الثالثة', callback_data: 'addid_year_3' },
                  { text: 'الفرقة الرابعة', callback_data: 'addid_year_4' }
                ]
              ]
            }
          });
          return new Response('OK');
        }

        if (state.step === 'ADD_BY_ID_TEAM') {
          const { targetId, full_name, phone, academic_year, department, role } = state.data;
          const teamName = text.trim();
          await clearState(cfg, tgId);

          const deptHeadId = await findDeptHeadId(cfg, department);

          const inserted = await sbFetch(cfg, `hp_users?select=${USER_SELECT}`, {
            method: 'POST',
            prefer: 'resolution=merge-duplicates,return=representation',
            body: JSON.stringify({
              telegram_id: targetId,
              username: '',
              full_name,
              phone,
              academic_year,
              department,
              team_name: teamName,
              head_id: deptHeadId,
              role,
              status: 'active',
              warnings_count: 0
            })
          });

          await syncTeamHierarchy(cfg, {
            department,
            teamName,
            leaderId: role === 'leader' ? targetId : null,
            supervisorId: role === 'supervisor' ? targetId : null,
            headId: deptHeadId
          });

          const u = inserted && inserted[0] ? inserted[0] : null;
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text:
              `✅ **تمت إضافة وتفعيل العضو بنجاح!**\n\n` +
              `• **الاسم:** ${full_name}\n` +
              `• **الـ ID:** \`${targetId}\`\n` +
              `• **التخصص:** ${DEPARTMENTS[department]}\n` +
              `• **التيم:** ${teamName}\n` +
              `• **الرتبة:** ${ROLES_AR[role]}`,
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(currentUser, tgId, cfg.ownerId)
          });

          if (u) {
            await tgSendSafe(cfg, {
              chat_id: targetId,
              text:
                `🎉 **أهلاً بك يا ${full_name} في Hult Prize BATU!**\n\n` +
                `تم تسجيلك وتفعيل حسابك بواسطة الإدارة:\n` +
                `• **التخصص:** ${DEPARTMENTS[department]}\n` +
                `• **التيم:** ${teamName}\n` +
                `• **الرتبة:** ${ROLES_AR[role]}\n\n` +
                `اضغط /start لفتح قائمتك مباشرة 👇`,
              parse_mode: 'Markdown',
              reply_markup: getMainKeyboard(u, targetId, cfg.ownerId)
            });
          }
          return new Response('OK');
        }

        if (state.step === 'EDIT_FULL_NAME') {
          const parts = text.split(/\s+/).filter(Boolean);
          if (parts.length < 2) {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: '⚠️ من فضلك اكتب اسمك الثلاثي بشكل صحيح:'
            });
            return new Response('OK');
          }
          await clearState(cfg, tgId);
          const updated = await sbFetch(cfg, `hp_users?telegram_id=eq.${tgId}&select=${USER_SELECT}`, {
            method: 'PATCH',
            body: JSON.stringify({ full_name: text })
          });
          const u = updated && updated[0] ? updated[0] : currentUser;
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: `✅ تم تحديث اسمك إلى **${text}**.`,
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(u, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (state.step === 'EDIT_PHONE') {
          if (!/^[0-9+]{10,15}$/.test(text)) {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: '⚠️ رقم التليفون غير صحيح، اكتب الرقم بالأرقام فقط (مثال: 01012345678):'
            });
            return new Response('OK');
          }
          await clearState(cfg, tgId);
          const updated = await sbFetch(cfg, `hp_users?telegram_id=eq.${tgId}&select=${USER_SELECT}`, {
            method: 'PATCH',
            body: JSON.stringify({ phone: text })
          });
          const u = updated && updated[0] ? updated[0] : currentUser;
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: `✅ تم تحديث رقم تليفونك إلى \`${text}\`.`,
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(u, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (state.step === 'RNTEAM_NEW_NAME') {
          const { department, oldTeamName, leaderId } = state.data;
          await clearState(cfg, tgId);

          await renameTeamCascade(cfg, department, oldTeamName, text, leaderId);
          const refreshedUser = await getUser(cfg, tgId);

          await tgSendSafe(cfg, {
            chat_id: chatId,
            text:
              `✅ **تم تغيير اسم التيم بنجاح!**\n` +
              `• **الاسم القديم:** ${oldTeamName}\n` +
              `• **الاسم الجديد:** ${text}\n` +
              `• تم تحديث الاسم تلقائياً في سجل التيم وعند جميع الأعضاء المرتبطين به.`,
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(refreshedUser || currentUser, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (state.step === 'WARN_SEARCH_USER') {
          const deptFilter = isAdminOrOwner(currentUser, tgId, cfg.ownerId) ? null : currentUser?.department;
          let matches = await searchUsersByName(cfg, text, deptFilter);
          if (currentUser && currentUser.role === 'leader') {
            matches = matches.filter(m => m.team_name === currentUser.team_name);
          }

          if (!matches.length) {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: `❌ لم أجد عضواً في نطاقك باسم "${text}". اكتب جزء آخر من الاسم:`
            });
            return new Response('OK');
          }

          await sendSearchMatches(
            cfg,
            chatId,
            `⚠️ اختر العضو لتسجيل تحذير غياب لـ "${text}":`,
            matches,
            'warn_pick'
          );
          return new Response('OK');
        }

        if (state.step === 'WARN_REASON') {
          const { targetId } = state.data;
          await clearState(cfg, tgId);

          if (!currentUser || !canIssueWarnings(currentUser, tgId, cfg.ownerId)) return new Response('OK');
          const targetUser = await getUser(cfg, targetId);
          if (!targetUser) return new Response('OK');

          const updatedUser = await applyAbsenceWarning(cfg, currentUser, targetUser, text);

          await tgSendSafe(cfg, {
            chat_id: chatId,
            text:
              `✅ تم تسجيل تحذير الغياب لـ **${updatedUser.full_name}**.\n` +
              `• **عدد التحذيرات:** ${updatedUser.warnings_count} / 3\n` +
              `• **الحالة الحالية:** ${updatedUser.status === 'suspended' ? '⛔ مستبعد / موقوف' : 'نشط'}`,
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(currentUser, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (state.step === 'WHIST_SEARCH_USER') {
          await clearState(cfg, tgId);
          const deptFilter = isAdminOrOwner(currentUser, tgId, cfg.ownerId) ? null : currentUser?.department;
          let matches = await searchUsersByName(cfg, text, deptFilter);
          if (currentUser && currentUser.role === 'leader') {
            matches = matches.filter(m => m.team_name === currentUser.team_name);
          }

          if (!matches.length) {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: `❌ لم أجد عضواً في نطاقك باسم "${text}".`,
              reply_markup: getMainKeyboard(currentUser, tgId, cfg.ownerId)
            });
            return new Response('OK');
          }

          if (matches.length === 1) {
            const warnings = await getWarningHistory(cfg, matches[0].telegram_id);
            await sendLongMessage(
              cfg,
              chatId,
              formatWarningHistory(matches[0], warnings),
              getMainKeyboard(currentUser, tgId, cfg.ownerId)
            );
            return new Response('OK');
          }

          await sendSearchMatches(
            cfg,
            chatId,
            `📜 اختر العضو لعرض سجل تحذيراته لـ "${text}":`,
            matches,
            'whist_pick'
          );
          return new Response('OK');
        }

        if (state.step === 'MGMT_SEARCH_USER') {
          await clearState(cfg, tgId);
          const asNum = Number(text);
          if (asNum && String(asNum) === text) {
            const u = await getUser(cfg, asNum);
            if (!u) {
              await tgSendSafe(cfg, { chat_id: chatId, text: '❌ لم يتم العثور على هذا الـ ID.' });
              return new Response('OK');
            }
            await showMemberManagementCard(cfg, chatId, u);
            return new Response('OK');
          }

          const matches = await searchUsersByName(cfg, text);
          if (matches.length === 0) {
            await tgSendSafe(cfg, { chat_id: chatId, text: `❌ لا توجد نتائج باسم "${text}".` });
            return new Response('OK');
          }
          if (matches.length === 1) {
            await showMemberManagementCard(cfg, chatId, matches[0]);
            return new Response('OK');
          }

          await sendSearchMatches(
            cfg,
            chatId,
            `🔎 اختر العضو المطلوب إدارته لـ "${text}":`,
            matches,
            'mgmt_pick'
          );
          return new Response('OK');
        }

        if (state.step === 'MGMT_MOVE_TEAM_PICK') {
          const { targetId, newDept } = state.data;
          const teams =
            (await sbFetch(
              cfg,
              `hp_teams?department=eq.${encodeURIComponent(newDept)}&select=id,team_name&order=team_name.asc`
            )) || [];

          if (teams.length === 0) {
            await clearState(cfg, tgId);
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: '⚠️ لا توجد تيمات مسجلة في هذا التخصص، لا يمكن إتمام النقل.'
            });
            return new Response('OK');
          }

          const inline_keyboard = teams.map(t => [
            {
              text: `📌 ${t.team_name}`,
              callback_data: `mgmt_moveteam_${targetId}_${t.id}`
            }
          ]);

          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: '⚠️ يرجى اختيار **تيم مسجل** من الأزرار التالية فقط (لن يتم النقل بكتابة اسم غير مسجل):',
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard }
          });
          return new Response('OK');
        }

        if (state.step === 'BCAST_MSG') {
          const { target } = state.data;
          await setState(cfg, tgId, 'BCAST_CONFIRM', { target, messageText: text });
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text:
              `📢 **معاينة الإعلان قبل البث:**\n` +
              `• **الفئة المستهدفة:** ${target}\n\n` +
              `---\n${text}\n---`,
            parse_mode: 'Markdown',
            reply_markup: {
              inline_keyboard: [
                [
                  { text: '✅ تأكيد وإرسال البث', callback_data: 'bcast_confirm' },
                  { text: '❌ إلغاء', callback_data: 'bcast_cancel' }
                ]
              ]
            }
          });
          return new Response('OK');
        }

        if (state.step === 'LEADER_SEND_ROSTER') {
          await clearState(cfg, tgId);
          if (!currentUser) return new Response('OK');

          await notifyAdminsAndOwner(
            cfg,
            `📋 **تشكيل تيم مرسل من الليدر**\n\n` +
              `• **الليدر:** ${currentUser.full_name} (\`${currentUser.phone}\` | \`${currentUser.telegram_id}\`)\n` +
              `• **التخصص:** ${DEPARTMENTS[currentUser.department]}\n` +
              `• **التيم الحالي:** ${currentUser.team_name}\n\n` +
              `📝 **البيانات المرسلة:**\n${text}`,
            {
              inline_keyboard: [
                [
                  {
                    text: '🔗 ربط هذا التشكيل بالبحث والأسماء',
                    callback_data: `sl_start_${currentUser.department}_${currentUser.telegram_id}`
                  }
                ]
              ]
            }
          );

          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: '✅ تم إرسال تشكيل تيمك للإدارة بنجاح، وسيتم ربطهم وتأكيد ذلك لك قريباً.',
            reply_markup: getMainKeyboard(currentUser, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (state.step === 'SL_TEAM_NAME') {
          const nextData = { ...state.data, teamName: text };
          await setState(cfg, tgId, 'SL_SEARCH_HEAD', nextData);
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text:
              `📌 التيم: **${text}**\n\n` +
              `👑 اكتب الآن **اسم الهيد (Head)** للبحث عنه واختياره، أو اضغط تخطي:`,
            parse_mode: 'Markdown',
            reply_markup: {
              inline_keyboard: [[{ text: '⏭️ تخطي الهيد', callback_data: 'sl_pick_head_skip' }]]
            }
          });
          return new Response('OK');
        }

        if (state.step === 'SL_SEARCH_HEAD') {
          const matches = await searchUsersByName(cfg, text, state.data.department);
          if (matches.length === 0) {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: `❌ لم أجد أحداً باسم "${text}". اكتب جزء آخر من الاسم أو اضغط تخطي:`,
              reply_markup: {
                inline_keyboard: [[{ text: '⏭️ تخطي الهيد', callback_data: 'sl_pick_head_skip' }]]
              }
            });
            return new Response('OK');
          }

          await sendSearchMatches(
            cfg,
            chatId,
            `👑 اختر **الهيد (Head)** من نتائج البحث لـ "${text}":`,
            matches,
            'sl_pick_head',
            [[{ text: '⏭️ تخطي الهيد', callback_data: 'sl_pick_head_skip' }]]
          );
          return new Response('OK');
        }

        if (state.step === 'SL_SEARCH_SUP') {
          const matches = await searchUsersByName(cfg, text, state.data.department);
          if (matches.length === 0) {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: `❌ لم أجد أحداً باسم "${text}". اكتب اسماً آخر أو اضغط تخطي:`,
              reply_markup: {
                inline_keyboard: [[{ text: '⏭️ تخطي المشرف', callback_data: 'sl_pick_sup_skip' }]]
              }
            });
            return new Response('OK');
          }

          await sendSearchMatches(
            cfg,
            chatId,
            `🛡️ اختر **المشرف (Supervisor)** من نتائج البحث لـ "${text}":`,
            matches,
            'sl_pick_sup',
            [[{ text: '⏭️ تخطي المشرف', callback_data: 'sl_pick_sup_skip' }]]
          );
          return new Response('OK');
        }

        if (state.step === 'SL_SEARCH_LEADER') {
          const matches = await searchUsersByName(cfg, text, state.data.department);
          if (matches.length === 0) {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: `❌ لم أجد أحداً باسم "${text}". اكتب جزء آخر من اسم الليدر:`
            });
            return new Response('OK');
          }

          await sendSearchMatches(
            cfg,
            chatId,
            `⭐ اختر **الليدر (Leader)** من نتائج البحث لـ "${text}":`,
            matches,
            'sl_pick_leader'
          );
          return new Response('OK');
        }

        if (state.step === 'SL_SEARCH_MEMBERS') {
          const queries = text
            .split(/[\n,،]+/)
            .map(s => s.trim())
            .filter(Boolean);

          const memberIds = [...(state.data.memberIds || [])];
          const memberNames = [...(state.data.memberNames || [])];
          const addedNow = [];
          const notFound = [];

          for (const q of queries) {
            const matches = await searchUsersByName(cfg, q, state.data.department);
            if (matches.length === 0) {
              notFound.push(q);
            } else if (matches.length === 1) {
              const u = matches[0];
              if (!memberIds.includes(u.telegram_id)) {
                memberIds.push(u.telegram_id);
                memberNames.push(`${u.full_name} (${u.phone})`);
              }
              addedNow.push(`${u.full_name} (${u.phone})`);
            } else {
              await sendSearchMatches(
                cfg,
                chatId,
                `🔎 يوجد أكثر من نتيجة لـ "${q}"، اختر العضو المطلوب:`,
                matches,
                'sl_pick_mem'
              );
            }
          }

          await setState(cfg, tgId, 'SL_SEARCH_MEMBERS', {
            ...state.data,
            memberIds,
            memberNames
          });

          let replyMsg = '';
          if (addedNow.length) replyMsg += `✅ تمت إضافة: **${addedNow.join('، ')}**\n`;
          if (notFound.length) replyMsg += `⚠️ لم يتم العثور على: **${notFound.join('، ')}** (تأكد أنهم سجلوا في البوت بـ /start)\n`;
          replyMsg += `\nإجمالي الأعضاء المحددين للتيم: **${memberIds.length}**\nأرسل أسماء إضافية أو اضغط **إنهاء وحفظ الربط** 👇`;

          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: replyMsg,
            parse_mode: 'Markdown',
            reply_markup: {
              inline_keyboard: [[{ text: '✅ إنهاء وحفظ الربط الآن', callback_data: 'sl_finish_now' }]]
            }
          });
          return new Response('OK');
        }

        if (state.step === 'FULL_NAME') {
          const parts = text.split(/\s+/).filter(Boolean);
          if (parts.length < 2) {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: '⚠️ من فضلك اكتب اسمك الثلاثي بشكل صحيح:',
              reply_markup: getMainKeyboard(null, tgId, cfg.ownerId)
            });
            return new Response('OK');
          }
          await setState(cfg, tgId, 'PHONE', { full_name: text });
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: '📱 ممتاز! اكتب الآن **رقم تليفونك** (يفضل عليه واتساب):',
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(null, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (state.step === 'PHONE') {
          if (!/^[0-9+]{10,15}$/.test(text)) {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: '⚠️ رقم التليفون غير صحيح، اكتب الرقم بالأرقام فقط (مثال: 01012345678):',
              reply_markup: getMainKeyboard(null, tgId, cfg.ownerId)
            });
            return new Response('OK');
          }
          await setState(cfg, tgId, 'ACADEMIC_YEAR', { ...state.data, phone: text });
          await tgSendSafe(cfg, {
            chat_id: chatId,
            text: '🎓 اختر **الفرقة الدراسية** الخاصة بك:',
            parse_mode: 'Markdown',
            reply_markup: {
              inline_keyboard: [
                [
                  { text: 'الفرقة الأولى', callback_data: 'reg_year_1' },
                  { text: 'الفرقة الثانية', callback_data: 'reg_year_2' }
                ],
                [
                  { text: 'الفرقة الثالثة', callback_data: 'reg_year_3' },
                  { text: 'الفرقة الرابعة', callback_data: 'reg_year_4' }
                ]
              ]
            }
          });
          return new Response('OK');
        }

        if (state.step === 'PROMOTE_ASK_ID') {
          const targetId = Number(text);
          if (!targetId) {
            await tgSendSafe(cfg, { chat_id: chatId, text: '⚠️ أرسل رقم ID صحيح:' });
            return new Response('OK');
          }

          const targetUser = await getUser(cfg, targetId);
          await clearState(cfg, tgId);

          if (!targetUser) {
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text: '❌ هذا الـ ID غير مسجل في البوت بعد. يمكنك إضافته مباشرة من زر **➕ إضافة عضو بالـ ID**.',
              parse_mode: 'Markdown'
            });
            return new Response('OK');
          }

          await tgSendSafe(cfg, {
            chat_id: chatId,
            text:
              `👤 **بيانات العضو:**\n` +
              `• **الاسم:** ${targetUser.full_name}\n` +
              `• **التليفون:** \`${targetUser.phone}\`\n` +
              `• **التخصص:** ${DEPARTMENTS[targetUser.department]}\n` +
              `• **الرتبة الحالية:** ${ROLES_AR[targetUser.role]} (${targetUser.status})\n\n` +
              `اختر الرتبة الجديدة لتفعيلها وإرسال إشعار له:`,
            parse_mode: 'Markdown',
            reply_markup: {
              inline_keyboard: [
                [{ text: '✅ تفعيل كـ Member', callback_data: `approve_${targetId}_member` }],
                [
                  { text: '⭐ Leader', callback_data: `promote_${targetId}_leader` },
                  { text: '🛡️ Supervisor', callback_data: `promote_${targetId}_supervisor` }
                ],
                [
                  { text: '👑 Head', callback_data: `promote_${targetId}_head` },
                  { text: '⚙️ Admin', callback_data: `promote_${targetId}_admin` }
                ]
              ]
            }
          });
          return new Response('OK');
        }

        if (state.step === 'PROMOTE_TEAM_NAME') {
          const { targetId, newRole } = state.data;
          const teamName = text;
          await clearState(cfg, tgId);

          const targetUser = await getUser(cfg, targetId);
          if (!targetUser) return new Response('OK');

          const deptHeadId = await findDeptHeadId(cfg, targetUser.department);

          const updated = await sbFetch(cfg, `hp_users?telegram_id=eq.${targetId}&select=${USER_SELECT}`, {
            method: 'PATCH',
            body: JSON.stringify({
              role: newRole,
              team_name: teamName,
              head_id: deptHeadId,
              status: 'active'
            })
          });

          await syncTeamHierarchy(cfg, {
            department: targetUser.department,
            teamName,
            leaderId: newRole === 'leader' ? targetId : null,
            supervisorId: newRole === 'supervisor' ? targetId : null,
            headId: deptHeadId
          });

          if (updated && updated[0]) {
            const u = updated[0];
            await tgSendSafe(cfg, {
              chat_id: chatId,
              text:
                `✅ تم تحديث رتبة **${u.full_name}** (\`${u.phone}\`) إلى **${ROLES_AR[newRole]}**\n` +
                `• **التخصص:** ${DEPARTMENTS[u.department]}\n` +
                `• **التيم:** ${teamName}`,
              parse_mode: 'Markdown'
            });

            await tgSendSafe(cfg, {
              chat_id: targetId,
              text:
                `🎉 **مبروك يا ${u.full_name}!**\n\n` +
                `تم تفعيل / ترقية حسابك في **Hult Prize BATU**:\n` +
                `• **الرتبة الجديدة:** ${ROLES_AR[newRole]}\n` +
                `• **التخصص:** ${DEPARTMENTS[u.department]}\n` +
                `• **التيم:** ${teamName}\n\n` +
                `تم فتح صلاحياتك الجديدة في القائمة بالأسفل 👇`,
              parse_mode: 'Markdown',
              reply_markup: getMainKeyboard(u, targetId, cfg.ownerId)
            });

            await notifyDepartmentHeads(
              cfg,
              u.department,
              `🎖️ **ترقية / تعيين في تخصصك (${DEPARTMENTS[u.department]}):**\n` +
                `• **الاسم:** ${u.full_name} (\`${u.phone}\`)\n` +
                `• **الرتبة:** ${ROLES_AR[newRole]}\n` +
                `• **التيم:** ${teamName}`,
              targetId
            );
          }
          return new Response('OK');
        }
      }
    } catch (err) {
      if (chatId && cfg.botToken) {
        await tgSendSafe(cfg, {
          chat_id: chatId,
          text: translateErrorToArabic(err && err.message ? err.message : err)
        });
      }
    }

    return new Response('OK', { status: 200 });
  }
};

