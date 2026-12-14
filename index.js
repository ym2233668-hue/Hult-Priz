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

// --- دوال التعامل مع Supabase REST API ---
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

// --- دوال Telegram API ---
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

  if (['leader', 'supervisor', 'head', 'admin', 'owner'].includes(user.role)) {
    keyboard.push([{ text: '👥 عرض نطاق فريقي' }]);
  }

  if (isAdminOrOwner(user, tgId, ownerId)) {
    keyboard.push([{ text: '⚡ تفعيل / ترقية بالـ ID' }, { text: '⏳ طلبات الانتظار' }]);
    keyboard.push([{ text: '📊 إحصائيات التخصصات' }]);
  }

  return { keyboard, resize_keyboard: true, is_persistent: true };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cfg = getConfig(env);

    // 1. مسار تفعيل الـ Webhook وفحص الإعدادات
    if (url.pathname === '/setup') {
      if (!cfg.botToken) {
        return new Response(JSON.stringify({ ok: false, error: 'BOT_TOKEN is missing in Cloudflare Variables' }), {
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

    // 2. أي طلب GET عادي يظهر حالة الـ Worker
    if (request.method !== 'POST') {
      return new Response('Hult Prize BATU Bot Worker is active 🚀', { status: 200 });
    }

    // 3. استقبال التحديثات من تليجرام (على /webhook أو /)
    let update;
    try {
      update = await request.json();
    } catch {
      return new Response('Invalid JSON', { status: 400 });
    }

    const chatId = update?.message?.chat?.id || update?.callback_query?.message?.chat?.id;

    try {
      // --- معالجة الأزرار المدمجة (Inline Buttons) ---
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

        // اختيار التخصص وحفظ العضو كـ Member Pending
        if (data.startsWith('reg_dept_')) {
          const state = await getState(cfg, tgId);
          if (!state || state.step !== 'DEPARTMENT') return new Response('OK');

          const department = data.replace('reg_dept_', '');
          const { full_name, phone, academic_year } = state.data;
          await clearState(cfg, tgId);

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

          // إشعار فوري للأونر والأدمنز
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
          const updated = await sbFetch(cfg, `hp_users?telegram_id=eq.${targetId}`, {
            method: 'PATCH',
            body: JSON.stringify({ role: 'member', status: 'active' })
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

          if (['head', 'admin'].includes(newRole)) {
            const teamName = newRole === 'head' ? 'Department Head' : 'High Board';
            const updated = await sbFetch(cfg, `hp_users?telegram_id=eq.${targetId}`, {
              method: 'PATCH',
              body: JSON.stringify({ role: newRole, team_name: teamName, status: 'active' })
            });

            if (updated && updated[0]) {
              const u = updated[0];
              await tgCall(cfg, 'editMessageText', {
                chat_id: chatId,
                message_id: messageId,
                text: `✅ تم تفعيل/ترقية **${u.full_name}** إلى **${ROLES_AR[newRole]}**.`,
                parse_mode: 'Markdown'
              });

              await tgCall(cfg, 'sendMessage', {
                chat_id: targetId,
                text:
                  `🎉 **مبروك يا ${u.full_name}!**\n\n` +
                  `تم ترقيتك لرتبة **${ROLES_AR[newRole]}** في تخصص **${DEPARTMENTS[u.department]}**.\n` +
                  `تم فتح صلاحياتك الجديدة في القائمة بالأسفل 👇`,
                parse_mode: 'Markdown',
                reply_markup: getMainKeyboard(u, targetId, cfg.ownerId)
              });
            }
            return new Response('OK');
          }

          await setState(cfg, tgId, 'PROMOTE_TEAM_NAME', { targetId, newRole });
          await tgCall(cfg, 'sendMessage', {
            chat_id: chatId,
            text: `اكتب الآن **اسم التيم** الذي سيتولاه هذا العضو كـ **${ROLES_AR[newRole]}** (مثال: Team A أو Team 1):`,
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(admin, tgId, cfg.ownerId)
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

        return new Response('OK');
      }

      // --- معالجة الرسائل النصية والزراير الدائمة ---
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

          await tgCall(cfg, 'sendMessage', {
            chat_id: chatId,
            text:
              `📋 **بطاقة العضوية - Hult Prize BATU**\n\n` +
              `• **الاسم:** ${user.full_name}\n` +
              `• **التليفون:** ${user.phone}\n` +
              `• **الفرقة:** الفرقة ${user.academic_year}\n` +
              `• **التخصص:** ${DEPARTMENTS[user.department]}\n` +
              `• **التيم:** ${user.team_name}\n` +
              `• **الرتبة:** ${ROLES_AR[user.role]}\n` +
              `• **الـ ID:** \`${user.telegram_id}\``,
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(user, tgId, cfg.ownerId)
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
            query += `&department=eq.${user.department}&supervisor_id=eq.${tgId}`;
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

          const all = await sbFetch(cfg, 'hp_users?select=department,status');
          if (!all) return new Response('OK');

          const lines = Object.keys(DEPARTMENTS).map(dept => {
            const activeCount = all.filter(u => u.department === dept && u.status === 'active').length;
            const pendingCount = all.filter(u => u.department === dept && u.status === 'pending').length;
            return `• **${DEPARTMENTS[dept]}**: ${activeCount} مفعّل | ${pendingCount} انتظار`;
          });

          await tgCall(cfg, 'sendMessage', {
            chat_id: chatId,
            text: `📊 **إحصائيات التخصصات في Hult Prize BATU:**\n\n${lines.join('\n')}`,
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(admin, tgId, cfg.ownerId)
          });
          return new Response('OK');
        }

        // --- خطوات المحادثة التفاعلية ---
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
            await tgCall(env, 'sendMessage', {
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

          const updated = await sbFetch(cfg, `hp_users?telegram_id=eq.${targetId}`, {
            method: 'PATCH',
            body: JSON.stringify({ role: newRole, team_name: teamName, status: 'active' })
          });

          if (updated && updated[0]) {
            const u = updated[0];
            await tgCall(cfg, 'sendMessage', {
              chat_id: chatId,
              text: `✅ تم تحديث رتبة **${u.full_name}** إلى **${ROLES_AR[newRole]}** (تيم: ${teamName}).`,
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
