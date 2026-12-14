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

function getConfig(env) {
  return {
    botToken: (env.BOT_TOKEN || '').trim(),
    sbUrl: (env.SUPABASE_URL || '').trim().replace(/\/+$/, ''),
    sbKey: (env.SUPABASE_SERVICE_KEY || '').trim(),
    ownerId: Number((env.OWNER_ID || '0').trim())
  };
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
  const data = await sbFetch(cfg, `hp_users?telegram_id=eq.${tgId}&limit=1`);
  return data && data.length ? data[0] : null;
}

async function searchUsersByName(cfg, queryName, department = null) {
  const clean = queryName.trim();
  if (!clean) return [];
  let path = `hp_users?full_name=ilike.*${encodeURIComponent(clean)}*&limit=8`;
  if (department) {
    path += `&department=eq.${encodeURIComponent(department)}`;
  }
  const res = await sbFetch(cfg, path);
  if ((!res || res.length === 0) && department) {
    // بحث عام في كل التخصصات لو مش موجود في نفس التخصص
    return (await sbFetch(cfg, `hp_users?full_name=ilike.*${encodeURIComponent(clean)}*&limit=8`)) || [];
  }
  return res || [];
}

async function getState(cfg, tgId) {
  const data = await sbFetch(cfg, `hp_states?telegram_id=eq.${tgId}&limit=1`);
  return data && data.length ? data[0] : null;
}

async function setState(cfg, tgId, step, data = {}) {
  await sbFetch(cfg, 'hp_states', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=representation',
    body: JSON.stringify({
      telegram_id: tgId,
      step,
      data,
      updated_at: new Date().toISOString()
    })
  });
}

async function clearState(cfg, tgId) {
  await sbFetch(cfg, `hp_states?telegram_id=eq.${tgId}`, { method: 'DELETE' });
}

async function tgCall(cfg, method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${cfg.botToken}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return res.json();
}

function isAdminOrOwner(user, tgId, ownerId) {
  return (ownerId && tgId === ownerId) || (user && ['admin', 'owner'].includes(user.role) && user.status === 'active');
}

async function findDeptHeadId(cfg, department) {
  const heads = await sbFetch(
    cfg,
    `hp_users?department=eq.${encodeURIComponent(department)}&role=eq.head&status=eq.active&limit=1`
  );
  return heads && heads[0] ? heads[0].telegram_id : null;
}

async function syncTeamHierarchy(cfg, { department, teamName, leaderId, supervisorId, headId }) {
  const resolvedHeadId = headId || (await findDeptHeadId(cfg, department));

  await sbFetch(cfg, 'hp_teams', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=representation',
    body: JSON.stringify({
      department,
      team_name: teamName,
      leader_id: leaderId ?? null,
      supervisor_id: supervisorId ?? null,
      head_id: resolvedHeadId ?? null
    })
  });

  if (resolvedHeadId) {
    await sbFetch(cfg, `hp_users?telegram_id=eq.${resolvedHeadId}`, {
      method: 'PATCH',
      body: JSON.stringify({ role: 'head', department, status: 'active' })
    });
  }

  if (leaderId) {
    const patchLeader = { role: 'leader', department, team_name: teamName, status: 'active' };
    if (resolvedHeadId) patchLeader.head_id = resolvedHeadId;
    if (supervisorId) patchLeader.supervisor_id = supervisorId;
    await sbFetch(cfg, `hp_users?telegram_id=eq.${leaderId}`, {
      method: 'PATCH',
      body: JSON.stringify(patchLeader)
    });
  }

  if (supervisorId) {
    const patchSup = { role: 'supervisor', department, team_name: teamName, status: 'active' };
    if (resolvedHeadId) patchSup.head_id = resolvedHeadId;
    await sbFetch(cfg, `hp_users?telegram_id=eq.${supervisorId}`, {
      method: 'PATCH',
      body: JSON.stringify(patchSup)
    });
  }

  const patchMembers = {};
  if (leaderId) patchMembers.leader_id = leaderId;
  if (supervisorId) patchMembers.supervisor_id = supervisorId;
  if (resolvedHeadId) patchMembers.head_id = resolvedHeadId;

  if (Object.keys(patchMembers).length > 0) {
    await sbFetch(
      cfg,
      `hp_users?department=eq.${encodeURIComponent(department)}&team_name=eq.${encodeURIComponent(teamName)}&role=eq.member`,
      {
        method: 'PATCH',
        body: JSON.stringify(patchMembers)
      }
    );
  }
}

async function linkDepartmentToHead(cfg, department, headId) {
  await sbFetch(cfg, `hp_users?department=eq.${encodeURIComponent(department)}&role=neq.head`, {
    method: 'PATCH',
    body: JSON.stringify({ head_id: headId })
  });
  await sbFetch(cfg, `hp_teams?department=eq.${encodeURIComponent(department)}`, {
    method: 'PATCH',
    body: JSON.stringify({ head_id: headId })
  });
}

function getMainKeyboard(user, tgId, ownerId) {
  if (!user || user.status !== 'active') {
    return {
      keyboard: [
        [{ text: '🆔 الحصول على الـ ID الخاص بي' }],
        [{ text: '🔄 تحديث حالة الحساب' }]
      ],
      resize_keyboard: true,
      is_persistent: true
    };
  }

  const keyboard = [
    [{ text: '👤 بياناتي ورتبتي' }, { text: '🆔 الحصول على الـ ID الخاص بي' }]
  ];

  if (user.role === 'leader') {
    keyboard.push([{ text: '📤 إرسال تشكيل تيمي للإدارة' }]);
  }

  if (['leader', 'supervisor', 'head', 'admin', 'owner'].includes(user.role)) {
    keyboard.push([{ text: '👥 عرض نطاق فريقي' }, { text: '🏢 هيكلة تخصصي' }]);
  }

  if (isAdminOrOwner(user, tgId, ownerId)) {
    keyboard.push([{ text: '🔍 ربط بالاسم والبحث' }, { text: '⚡ تفعيل / ترقية بالـ ID' }]);
    keyboard.push([{ text: '⏳ طلبات الانتظار' }, { text: '📊 إحصائيات التخصصات' }]);
  }

  return { keyboard, resize_keyboard: true, is_persistent: true };
}

// دالة مساعدة لعرض نتائج البحث كأزرار اختيار
async function sendSearchMatches(cfg, chatId, title, matches, callbackPrefix, extraButtons = []) {
  const inline_keyboard = matches.map(u => [
    {
      text: `${u.full_name} (${DEPARTMENTS[u.department] || u.department} - ${u.role})`,
      callback_data: `${callbackPrefix}_${u.telegram_id}`
    }
  ]);
  for (const row of extraButtons) {
    inline_keyboard.push(row);
  }
  await tgCall(cfg, 'sendMessage', {
    chat_id: chatId,
    text: title,
    parse_mode: 'Markdown',
    reply_markup: { inline_keyboard }
  });
}

export default {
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
              ownerId: cfg.ownerId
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
      return new Response('Invalid JSON', { status: 400 });
    }

    const chatId = update?.message?.chat?.id || update?.callback_query?.message?.chat?.id;

    try {
      // ==========================================
      // 1. معالجة الأزرار المدمجة (Inline Buttons)
      // ==========================================
      if (update.callback_query) {
        const cb = update.callback_query;
        const tgId = cb.from.id;
        const messageId = cb.message.message_id;
        const data = cb.data;

        await tgCall(cfg, 'answerCallbackQuery', { callback_query_id: cb.id });

        // اختيار الفرقة الدراسية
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

        // اختيار التخصص عند التسجيل
        if (data.startsWith('reg_dept_')) {
          const state = await getState(cfg, tgId);
          if (!state || state.step !== 'DEPARTMENT') return new Response('OK');

          const department = data.replace('reg_dept_', '');
          const { full_name, phone, academic_year } = state.data;
          await clearState(cfg, tgId);

          const deptHeadId = await findDeptHeadId(cfg, department);

          const inserted = await sbFetch(cfg, 'hp_users', {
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
              status: 'pending'
            })
          });

          const newUser = inserted ? inserted[0] : null;

          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text:
              `✅ **تم تسجيل بياناتك بنجاح كـ Member!**\n\n` +
              `• **الاسم:** ${full_name}\n` +
              `• **التليفون:** ${phone}\n` +
              `• **الفرقة:** ${academic_year}\n` +
              `• **التخصص:** ${DEPARTMENTS[department]}\n\n` +
              `⏳ حسابك الآن في انتظار التفعيل من الأونر أو الأدمن، وسيصلك إشعار فور التفعيل.`,
            parse_mode: 'Markdown'
          });

          await tgCall(cfg, 'sendMessage', {
            chat_id: chatId,
            text: 'القائمة السفلية جاهزة دائماً لطلب الـ ID أو تحديث الحالة 👇',
            reply_markup: getMainKeyboard(newUser, tgId, cfg.ownerId)
          });

          const admins = await sbFetch(cfg, 'hp_users?role=in.(admin,owner)&status=eq.active&select=telegram_id');
          const notifyIds = new Set([cfg.ownerId, ...(admins || []).map(a => a.telegram_id)].filter(Boolean));

          for (const adminId of notifyIds) {
            await tgCall(cfg, 'sendMessage', {
              chat_id: adminId,
              text:
                `🆕 **طلب تسجيل عضو جديد (Member):**\n\n` +
                `• **الاسم:** ${full_name}\n` +
                `• **التليفون:** ${phone}\n` +
                `• **الفرقة:** ${academic_year}\n` +
                `• **التخصص:** ${DEPARTMENTS[department]}\n` +
                `• **الـ ID:** \`${tgId}\``,
              parse_mode: 'Markdown',
              reply_markup: {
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
            });
          }
          return new Response('OK');
        }

        // تفعيل كـ Member
        if (data.startsWith('approve_') && data.endsWith('_member')) {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          const targetId = Number(data.split('_')[1]);
          const currentTarget = await getUser(cfg, targetId);
          const deptHeadId = currentTarget ? await findDeptHeadId(cfg, currentTarget.department) : null;

          const updated = await sbFetch(cfg, `hp_users?telegram_id=eq.${targetId}`, {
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
              text: `✅ تم تفعيل **${u.full_name}** كـ **Member** في **${DEPARTMENTS[u.department]}**.`,
              parse_mode: 'Markdown'
            });

            await tgCall(cfg, 'sendMessage', {
              chat_id: targetId,
              text:
                `🎉 **تم تفعيل حسابك في Hult Prize BATU!**\n` +
                `• **الرتبة:** عضو (Member)\n` +
                `• **التخصص:** ${DEPARTMENTS[u.department]}\n\n` +
                `تم تحديث القائمة بالأسفل 👇`,
              parse_mode: 'Markdown',
              reply_markup: getMainKeyboard(u, targetId, cfg.ownerId)
            });
          }
          return new Response('OK');
        }

        // ترقية إلى Leader / Supervisor / Head / Admin
        if (data.startsWith('promote_')) {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          const [, targetIdStr, newRole] = data.split('_');
          const targetId = Number(targetIdStr);
          const targetUser = await getUser(cfg, targetId);
          if (!targetUser) return new Response('OK');

          if (newRole === 'head') {
            const updated = await sbFetch(cfg, `hp_users?telegram_id=eq.${targetId}`, {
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
                text: `👑 تم تنصيب **${u.full_name}** كـ **هيد التخصص (${DEPARTMENTS[u.department]})**.`,
                parse_mode: 'Markdown'
              });

              await tgCall(cfg, 'sendMessage', {
                chat_id: targetId,
                text:
                  `🎉 **مبروك يا ${u.full_name}!**\n\n` +
                  `تم تعيينك **هيد التخصص (Head)** لـ **${DEPARTMENTS[u.department]}**.\n` +
                  `تم فتح صلاحياتك في القائمة بالأسفل 👇`,
                parse_mode: 'Markdown',
                reply_markup: getMainKeyboard(u, targetId, cfg.ownerId)
              });
            }
            return new Response('OK');
          }

          if (newRole === 'admin') {
            const updated = await sbFetch(cfg, `hp_users?telegram_id=eq.${targetId}`, {
              method: 'PATCH',
              body: JSON.stringify({ role: 'admin', team_name: 'High Board', status: 'active' })
            });

            if (updated && updated[0]) {
              const u = updated[0];
              await tgCall(cfg, 'editMessageText', {
                chat_id: chatId,
                message_id: messageId,
                text: `⚙️ تم تفعيل/ترقية **${u.full_name}** إلى **أدمن عام (Admin)**.`,
                parse_mode: 'Markdown'
              });

              await tgCall(cfg, 'sendMessage', {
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
          await tgCall(cfg, 'sendMessage', {
            chat_id: chatId,
            text: `اكتب الآن **اسم التيم** الذي سيتولاه **${targetUser.full_name}** كـ **${ROLES_AR[newRole]}**:`,
            parse_mode: 'Markdown'
          });
          return new Response('OK');
        }

        // رفض وحذف الطلب
        if (data.startsWith('reject_')) {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          const targetId = Number(data.replace('reject_', ''));
          await sbFetch(cfg, `hp_users?telegram_id=eq.${targetId}`, { method: 'DELETE' });
          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: `❌ تم رفض وحذف الطلب الخاص بالـ ID: \`${targetId}\`.`,
            parse_mode: 'Markdown'
          });
          return new Response('OK');
        }

        // ====================================================
        // مسار الربط بالبحث والأسماء (Search & Link Wizard)
        // ====================================================

        // بدء الربط من إشعار الليدر مباشرة: sl_start_<dept>_<leaderId>
        if (data.startsWith('sl_start_')) {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          const parts = data.split('_');
          const dept = parts[2];
          const leaderId = Number(parts[3]);
          const leaderObj = await getUser(cfg, leaderId);

          await setState(cfg, tgId, 'SL_TEAM_NAME', {
            department: dept,
            leaderId,
            leaderName: leaderObj ? leaderObj.full_name : String(leaderId),
            teamName: leaderObj && leaderObj.team_name !== 'General' ? leaderObj.team_name : ''
          });

          await tgCall(cfg, 'sendMessage', {
            chat_id: chatId,
            text:
              `🔗 **بدء الربط بالبحث لتيم الليدر: ${leaderObj ? leaderObj.full_name : leaderId}**\n` +
              `التخصص: **${DEPARTMENTS[dept]}**\n\n` +
              `اكتب الآن **اسم التيم** (مثال: Team 1 أو Alpha):`,
            parse_mode: 'Markdown'
          });
          return new Response('OK');
        }

        // اختيار التخصص من زرار "🔍 ربط بالاسم والبحث"
        if (data.startsWith('sl_dept_')) {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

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

        // اختيار الهيد من نتائج البحث
        if (data.startsWith('sl_pick_head_')) {
          const state = await getState(cfg, tgId);
          if (!state) return new Response('OK');

          const val = data.replace('sl_pick_head_', '');
          const headId = val === 'skip' ? null : Number(val);
          const headObj = headId ? await getUser(cfg, headId) : null;

          await setState(cfg, tgId, 'SL_SEARCH_SUP', {
            ...state.data,
            headId,
            headName: headObj ? headObj.full_name : 'بدون تحديد'
          });

          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: `✅ الهيد: **${headObj ? headObj.full_name : 'تخطي'}**`,
            parse_mode: 'Markdown'
          });

          await tgCall(cfg, 'sendMessage', {
            chat_id: chatId,
            text: '🛡️ اكتب الآن **اسم المشرف (Supervisor)** للبحث عنه، أو اضغط تخطي:',
            parse_mode: 'Markdown',
            reply_markup: {
              inline_keyboard: [[{ text: '⏭️ تخطي المشرف', callback_data: 'sl_pick_sup_skip' }]]
            }
          });
          return new Response('OK');
        }

        // اختيار المشرف من نتائج البحث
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

          // لو الليدر معروف مسبقاً (من إشعار الليدر) نروح للأعضاء مباشرة
          if (nextData.leaderId) {
            await setState(cfg, tgId, 'SL_SEARCH_MEMBERS', { ...nextData, memberIds: [], memberNames: [] });
            await tgCall(cfg, 'sendMessage', {
              chat_id: chatId,
              text:
                `⭐ الليدر: **${nextData.leaderName}**\n\n` +
                `👥 اكتب الآن **أسماء الأعضاء (Members)** للبحث وربطهم بالتيم (كل اسم في سطر أو مفصولين بفاصلة، أو اكتب \`تم\` للإنهاء والحفظ):`,
              parse_mode: 'Markdown',
              reply_markup: {
                inline_keyboard: [[{ text: '✅ إنهاء وحفظ الربط الآن', callback_data: 'sl_finish_now' }]]
              }
            });
          } else {
            await setState(cfg, tgId, 'SL_SEARCH_LEADER', nextData);
            await tgCall(cfg, 'sendMessage', {
              chat_id: chatId,
              text: '⭐ اكتب الآن **اسم الليدر (Team Leader)** للبحث عنه واختياره:',
              parse_mode: 'Markdown'
            });
          }
          return new Response('OK');
        }

        // اختيار الليدر من نتائج البحث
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

          await tgCall(cfg, 'sendMessage', {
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

        // اختيار عضو من نتائج البحث المتعددة
        if (data.startsWith('sl_pick_mem_')) {
          const state = await getState(cfg, tgId);
          if (!state || state.step !== 'SL_SEARCH_MEMBERS') return new Response('OK');

          const memId = Number(data.replace('sl_pick_mem_', ''));
          const memObj = await getUser(cfg, memId);
          const memberIds = Array.from(new Set([...(state.data.memberIds || []), memId]));
          const memberNames = Array.from(
            new Set([...(state.data.memberNames || []), memObj ? memObj.full_name : String(memId)])
          );

          await setState(cfg, tgId, 'SL_SEARCH_MEMBERS', {
            ...state.data,
            memberIds,
            memberNames
          });

          await tgCall(cfg, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: `➕ تمت إضافة العضو: **${memObj ? memObj.full_name : memId}** (إجمالي المحددين: ${memberIds.length})`,
            parse_mode: 'Markdown',
            reply_markup: {
              inline_keyboard: [[{ text: '✅ إنهاء وحفظ الربط الآن', callback_data: 'sl_finish_now' }]]
            }
          });
          return new Response('OK');
        }

        // تنفيذ الحفظ النهائي للربط وإرسال الإشعارات للجميع
        if (data === 'sl_finish_now') {
          const state = await getState(cfg, tgId);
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

          // 1. ربط التيم والهيد والمشرف والليدر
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

          // 2. تحديث وربط كل الأعضاء المحددين وتفعيلهم
          for (const mId of memberIds) {
            const updatedMem = await sbFetch(cfg, `hp_users?telegram_id=eq.${mId}`, {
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
            });

            if (updatedMem && updatedMem[0]) {
              const mu = updatedMem[0];
              await tgCall(cfg, 'sendMessage', {
                chat_id: mId,
                text:
                  `🔗 **تم ربطك وتفعيلك في تيمك على Hult Prize BATU!**\n\n` +
                  `• **التخصص:** ${DEPARTMENTS[department]}\n` +
                  `• **التيم:** ${teamName}\n` +
                  `• **الليدر:** ${leaderName || 'غير محدد'}\n` +
                  `• **المشرف:** ${supervisorName || 'غير محدد'}\n` +
                  `• **هيد التخصص:** ${headName || 'غير محدد'}`,
                parse_mode: 'Markdown',
                reply_markup: getMainKeyboard(mu, mId, cfg.ownerId)
              });
            }
          }

          // إشعار الليدر بتأكيد ربط تيمه
          if (leaderId) {
            const lUser = await getUser(cfg, leaderId);
            if (lUser) {
              await tgCall(cfg, 'sendMessage', {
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

      // ==========================================
      // 2. معالجة الرسائل النصية والزراير الدائمة
      // ==========================================
      if (update.message && update.message.text) {
        const msg = update.message;
        const tgId = msg.from.id;
        const text = msg.text.trim();

        if (text === '/start') {
          await clearState(cfg, tgId);
          let user = await getUser(cfg, tgId);

          if (!user && cfg.ownerId && tgId === cfg.ownerId) {
            const inserted = await sbFetch(cfg, 'hp_users', {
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
                status: 'active'
              })
            });
            user = inserted ? inserted[0] : null;
          }

          if (user) {
            if (user.status === 'suspended') {
              await tgCall(cfg, 'sendMessage', {
                chat_id: chatId,
                text: '⛔ تم إيقاف حسابك مؤقتاً. تواصل مع الإدارة.',
                reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
              });
              return new Response('OK');
            }
            if (user.status === 'pending') {
              await tgCall(cfg, 'sendMessage', {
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

            await tgCall(cfg, 'sendMessage', {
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
          await tgCall(cfg, 'sendMessage', {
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
            : 'في انتظار التفعيل ⏳';

          await tgCall(cfg, 'sendMessage', {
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
            await tgCall(cfg, 'sendMessage', {
              chat_id: chatId,
              text: 'لم يكتمل تسجيلك بعد. أرسل اسمك الثلاثي أو اضغط /start للبدء.',
              reply_markup: getMainKeyboard(null, tgId, cfg.ownerId)
            });
            return new Response('OK');
          }
          if (user.status === 'active') {
            await tgCall(cfg, 'sendMessage', {
              chat_id: chatId,
              text: `✅ تم تفعيل حسابك بنجاح!\nالرتبة: **${ROLES_AR[user.role]}**\nالتخصص: **${DEPARTMENTS[user.department]}**`,
              parse_mode: 'Markdown',
              reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
            });
          } else {
            await tgCall(cfg, 'sendMessage', {
              chat_id: chatId,
              text: '⏳ حسابك ما زال في انتظار تفعيل الأدمن أو الأونر.',
              reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
            });
          }
          return new Response('OK');
        }

        if (text === '👤 بياناتي ورتبتي') {
          const user = await getUser(cfg, tgId);
          if (!user || user.status !== 'active') return new Response('OK');

          let headName = 'غير محدد';
          let supName = 'غير محدد';
          let leaderName = 'غير محدد';
          if (user.head_id) {
            const h = await getUser(cfg, user.head_id);
            if (h) headName = h.full_name;
          }
          if (user.supervisor_id) {
            const s = await getUser(cfg, user.supervisor_id);
            if (s) supName = s.full_name;
          }
          if (user.leader_id) {
            const l = await getUser(cfg, user.leader_id);
            if (l) leaderName = l.full_name;
          }

          await tgCall(cfg, 'sendMessage', {
            chat_id: chatId,
            text:
              `📋 **بطاقة العضوية - Hult Prize BATU**\n\n` +
              `• **الاسم:** ${user.full_name}\n` +
              `• **التليفون:** ${user.phone}\n` +
              `• **الفرقة:** الفرقة ${user.academic_year}\n` +
              `• **التخصص:** ${DEPARTMENTS[user.department]}\n` +
              `• **التيم:** ${user.team_name}\n` +
              `• **الليدر:** ${leaderName}\n` +
              `• **المشرف:** ${supName}\n` +
              `• **هيد التخصص:** ${headName}\n` +
              `• **الرتبة:** ${ROLES_AR[user.role]}\n` +
              `• **الـ ID:** \`${user.telegram_id}\``,
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        // زرار الليدر لإرسال أسماء تيمه والمشرف والهيد للإدارة
        if (text === '📤 إرسال تشكيل تيمي للإدارة') {
          const user = await getUser(cfg, tgId);
          if (!user || user.status !== 'active' || user.role !== 'leader') return new Response('OK');

          await setState(cfg, tgId, 'LEADER_SEND_ROSTER', {});
          await tgCall(cfg, 'sendMessage', {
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

        // زرار الأدمن/الأونر لبدء الربط بالاسم والبحث
        if (text === '🔍 ربط بالاسم والبحث') {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          const inline_keyboard = Object.entries(DEPARTMENTS).map(([key, label]) => [
            { text: label, callback_data: `sl_dept_${key}` }
          ]);

          await tgCall(cfg, 'sendMessage', {
            chat_id: chatId,
            text: '🔍 **الربط الهيكلي بالاسم والبحث**\n\nاختر **التخصص** أولاً:',
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard }
          });
          return new Response('OK');
        }

        if (text === '👥 عرض نطاق فريقي') {
          const user = await getUser(cfg, tgId);
          if (!user || user.status !== 'active') return new Response('OK');

          let query = 'hp_users?status=eq.active';
          if (user.role === 'leader') {
            query += `&department=eq.${user.department}&team_name=eq.${encodeURIComponent(user.team_name)}`;
          } else if (user.role === 'supervisor') {
            query += `&department=eq.${user.department}&or=(supervisor_id.eq.${tgId},telegram_id.eq.${tgId})`;
          } else if (user.role === 'head') {
            query += `&department=eq.${user.department}`;
          } else if (!['admin', 'owner'].includes(user.role)) {
            return new Response('OK');
          }

          const members = await sbFetch(cfg, `${query}&order=role.asc`);
          if (!members || members.length === 0) {
            await tgCall(cfg, 'sendMessage', {
              chat_id: chatId,
              text: 'لا يوجد أعضاء مسجلون في نطاقك حالياً.',
              reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
            });
            return new Response('OK');
          }

          const list = members
            .map((m, i) => `${i + 1}. **${m.full_name}** | ${ROLES_AR[m.role]} | تيم: ${m.team_name} | 📞 ${m.phone}`)
            .join('\n');

          await tgCall(cfg, 'sendMessage', {
            chat_id: chatId,
            text: `👥 **الأعضاء في نطاق صلاحياتك (${members.length}):**\n\n${list}`,
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (text === '🏢 هيكلة تخصصي') {
          const user = await getUser(cfg, tgId);
          if (!user || user.status !== 'active') return new Response('OK');

          const dept = user.department;
          const deptUsers = await sbFetch(cfg, `hp_users?department=eq.${encodeURIComponent(dept)}&status=eq.active`);
          const deptTeams = await sbFetch(cfg, `hp_teams?department=eq.${encodeURIComponent(dept)}`);

          const heads = (deptUsers || []).filter(u => u.role === 'head');
          const sups = (deptUsers || []).filter(u => u.role === 'supervisor');
          const leaders = (deptUsers || []).filter(u => u.role === 'leader');
          const members = (deptUsers || []).filter(u => u.role === 'member');

          const headText = heads.length ? heads.map(h => h.full_name).join('، ') : 'لم يُعيّن بعد';
          const supText = sups.length ? sups.map(s => `${s.full_name} [${s.team_name}]`).join('، ') : 'لا يوجد';
          const leaderText = leaders.length ? leaders.map(l => `${l.full_name} [${l.team_name}]`).join('، ') : 'لا يوجد';

          const teamsLines = (deptTeams || []).map(t => {
            const teamMembers = members.filter(m => m.team_name === t.team_name);
            const lObj = leaders.find(l => l.telegram_id === t.leader_id);
            const mNames = teamMembers.map(m => m.full_name).join('، ');
            return `• **${t.team_name}** (ليدر: ${lObj ? lObj.full_name : 'غير محدد'})\n  الأعضاء (${teamMembers.length}): ${mNames || 'لا يوجد'}`;
          });

          await tgCall(cfg, 'sendMessage', {
            chat_id: chatId,
            text:
              `🏢 **هيكلة تخصص ${DEPARTMENTS[dept]}**\n\n` +
              `👑 **هيد التخصص:** ${headText}\n` +
              `🛡️ **المشرفون:** ${supText}\n` +
              `⭐ **الليدرز:** ${leaderText}\n\n` +
              `📌 **التيمات المسجلة:**\n${teamsLines.length ? teamsLines.join('\n') : 'لا توجد تيمات مسجلة بعد'}`,
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (text === '⏳ طلبات الانتظار') {
          const admin = await getUser(cfg, tgId);
          if (!isAdminOrOwner(admin, tgId, cfg.ownerId)) return new Response('OK');

          const pendingUsers = await sbFetch(cfg, 'hp_users?status=eq.pending&limit=10');
          if (!pendingUsers || pendingUsers.length === 0) {
            await tgCall(cfg, 'sendMessage', {
              chat_id: chatId,
              text: '✅ لا توجد طلبات معلّقة حالياً.',
              reply_markup: getMainKeyboard(admin, tgId, cfg.ownerId)
            });
            return new Response('OK');
          }

          for (const u of pendingUsers) {
            await tgCall(cfg, 'sendMessage', {
              chat_id: chatId,
              text:
                `🆕 **طلب انضمام جديد:**\n` +
                `• **الاسم:** ${u.full_name}\n` +
                `• **التليفون:** ${u.phone}\n` +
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
          await tgCall(cfg, 'sendMessage', {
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
            const hasHead = all.some(u => u.department === dept && u.role === 'head' && u.status === 'active') ? '👑 هيد مفعّل' : 'بدون هيد';
            return `• **${DEPARTMENTS[dept]}**: ${activeCount} مفعّل | ${pendingCount} انتظار | ${hasHead}`;
          });

          await tgCall(cfg, 'sendMessage', {
            chat_id: chatId,
            text: `📊 **إحصائيات التخصصات في Hult Prize BATU:**\n\n${lines.join('\n')}`,
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(admin, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        // ==========================================
        // 3. خطوات المحادثة التفاعلية (State Machine)
        // ==========================================
        const state = await getState(cfg, tgId);
        if (!state) {
          const user = await getUser(cfg, tgId);
          await tgCall(cfg, 'sendMessage', {
            chat_id: chatId,
            text: 'اختر من القائمة بالأسفل أو اضغط /start للبدء 👇',
            reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        // استقبال تشكيل التيم من الليدر وإرساله للإدارة مع زرار ربط مباشر
        if (state.step === 'LEADER_SEND_ROSTER') {
          const leader = await getUser(cfg, tgId);
          await clearState(cfg, tgId);
          if (!leader) return new Response('OK');

          const admins = await sbFetch(cfg, 'hp_users?role=in.(admin,owner)&status=eq.active&select=telegram_id');
          const notifyIds = new Set([cfg.ownerId, ...(admins || []).map(a => a.telegram_id)].filter(Boolean));

          for (const adminId of notifyIds) {
            await tgCall(cfg, 'sendMessage', {
              chat_id: adminId,
              text:
                `📋 **تشكيل تيم مرسل من الليدر**\n\n` +
                `• **الليدر:** ${leader.full_name} (\`${leader.telegram_id}\`)\n` +
                `• **التخصص:** ${DEPARTMENTS[leader.department]}\n` +
                `• **التيم الحالي:** ${leader.team_name}\n\n` +
                `📝 **البيانات المرسلة:**\n${text}`,
              parse_mode: 'Markdown',
              reply_markup: {
                inline_keyboard: [
                  [
                    {
                      text: '🔗 ربط هذا التشكيل بالبحث والأسماء',
                      callback_data: `sl_start_${leader.department}_${leader.telegram_id}`
                    }
                  ]
                ]
              }
            });
          }

          await tgCall(cfg, 'sendMessage', {
            chat_id: chatId,
            text: '✅ تم إرسال تشكيل تيمك للإدارة بنجاح، وسيتم ربطهم وتأكيد ذلك لك قريباً.',
            reply_markup: getMainKeyboard(leader, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        // --- خطوات معالج الربط بالبحث والأسماء ---
        if (state.step === 'SL_TEAM_NAME') {
          const nextData = { ...state.data, teamName: text };
          await setState(cfg, tgId, 'SL_SEARCH_HEAD', nextData);
          await tgCall(cfg, 'sendMessage', {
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
            await tgCall(cfg, 'sendMessage', {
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
            await tgCall(cfg, 'sendMessage', {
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
            await tgCall(cfg, 'sendMessage', {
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
                memberNames.push(u.full_name);
              }
              addedNow.push(u.full_name);
            } else {
              // لو في أكتر من تطابق، اعرض أزرار اختيار لهذا الاسم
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

          await tgCall(cfg, 'sendMessage', {
            chat_id: chatId,
            text: replyMsg,
            parse_mode: 'Markdown',
            reply_markup: {
              inline_keyboard: [[{ text: '✅ إنهاء وحفظ الربط الآن', callback_data: 'sl_finish_now' }]]
            }
          });
          return new Response('OK');
        }

        // --- خطوات التسجيل والترقية المعتادة ---
        if (state.step === 'FULL_NAME') {
          const parts = text.split(/\s+/).filter(Boolean);
          if (parts.length < 2) {
            await tgCall(cfg, 'sendMessage', {
              chat_id: chatId,
              text: '⚠️ من فضلك اكتب اسمك الثلاثي بشكل صحيح:',
              reply_markup: getMainKeyboard(null, tgId, cfg.ownerId)
            });
            return new Response('OK');
          }
          await setState(cfg, tgId, 'PHONE', { full_name: text });
          await tgCall(cfg, 'sendMessage', {
            chat_id: chatId,
            text: '📱 ممتاز! اكتب الآن **رقم تليفونك** (يفضل عليه واتساب):',
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(null, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        if (state.step === 'PHONE') {
          if (!/^[0-9+]{10,15}$/.test(text)) {
            await tgCall(cfg, 'sendMessage', {
              chat_id: chatId,
              text: '⚠️ رقم التليفون غير صحيح، اكتب الرقم بالأرقام فقط (مثال: 01012345678):',
              reply_markup: getMainKeyboard(null, tgId, cfg.ownerId)
            });
            return new Response('OK');
          }
          await setState(cfg, tgId, 'ACADEMIC_YEAR', { ...state.data, phone: text });
          await tgCall(cfg, 'sendMessage', {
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
            await tgCall(cfg, 'sendMessage', { chat_id: chatId, text: '⚠️ أرسل رقم ID صحيح:' });
            return new Response('OK');
          }

          const targetUser = await getUser(cfg, targetId);
          await clearState(cfg, tgId);

          if (!targetUser) {
            await tgCall(cfg, 'sendMessage', {
              chat_id: chatId,
              text: '❌ هذا الـ ID غير مسجل في البوت بعد. اطلب منه يضغط /start الأول.'
            });
            return new Response('OK');
          }

          await tgCall(cfg, 'sendMessage', {
            chat_id: chatId,
            text:
              `👤 **بيانات العضو:**\n` +
              `• **الاسم:** ${targetUser.full_name}\n` +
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

          const updated = await sbFetch(cfg, `hp_users?telegram_id=eq.${targetId}`, {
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
            await tgCall(cfg, 'sendMessage', {
              chat_id: chatId,
              text:
                `✅ تم تحديث رتبة **${u.full_name}** إلى **${ROLES_AR[newRole]}**\n` +
                `• **التخصص:** ${DEPARTMENTS[u.department]}\n` +
                `• **التيم:** ${teamName}`,
              parse_mode: 'Markdown'
            });

            await tgCall(cfg, 'sendMessage', {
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
          }
          return new Response('OK');
        }
      }
    } catch (err) {
      if (chatId && cfg.botToken) {
        await tgCall(cfg, 'sendMessage', {
          chat_id: chatId,
          text: `⚠️ خطأ تقني: ${err.message}`
        });
      }
    }

    return new Response('OK', { status: 200 });
  }
};
