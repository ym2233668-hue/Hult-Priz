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

// --- دوال التعامل مع Supabase REST API ---
async function sbFetch(env, path, options = {}) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    ...options,
    headers: {
      'apikey': env.SUPABASE_SERVICE_KEY,
      'Authorization': `Bearer ${env.SUPABASE_SERVICE_KEY}`,
      'Content-Type': 'application/json',
      'Prefer': options.prefer || 'return=representation',
      ...(options.headers || {})
    }
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Supabase ${res.status}: ${text}`);
  }
  return text ? JSON.parse(text) : null;
}

async function getUser(env, tgId) {
  const data = await sbFetch(env, `hp_users?telegram_id=eq.${tgId}&limit=1`);
  return data && data.length ? data[0] : null;
}

async function getState(env, tgId) {
  const data = await sbFetch(env, `hp_states?telegram_id=eq.${tgId}&limit=1`);
  return data && data.length ? data[0] : null;
}

async function setState(env, tgId, step, data = {}) {
  await sbFetch(env, 'hp_states', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=representation',
    body: JSON.stringify({ telegram_id: tgId, step, data, updated_at: new Date().toISOString() })
  });
}

async function clearState(env, tgId) {
  await sbFetch(env, `hp_states?telegram_id=eq.${tgId}`, { method: 'DELETE' });
}

// --- دوال Telegram API ---
async function tgCall(env, method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return res.json();
}

function isAdminOrOwner(user, tgId, ownerId) {
  return tgId === ownerId || (user && ['admin', 'owner'].includes(user.role) && user.status === 'active');
}

// كيبورد دائم الظهور للمستخدم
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
    const OWNER_ID = Number(env.OWNER_ID);

    if (url.pathname === '/setup') {
      const webhookUrl = `${url.origin}/webhook`;
      const result = await tgCall(env, 'setWebhook', { url: webhookUrl });
      return new Response(JSON.stringify({ webhookUrl, telegramResponse: result }, null, 2), {
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (request.method !== 'POST' || url.pathname !== '/webhook') {
      return new Response('Hult Prize BATU Bot Worker is active 🚀', { status: 200 });
    }

    try {
      const update = await request.json();

      // 1. معالجة الأزرار المدمجة (Inline Buttons)
      if (update.callback_query) {
        const cb = update.callback_query;
        const tgId = cb.from.id;
        const chatId = cb.message.chat.id;
        const messageId = cb.message.message_id;
        const data = cb.data;

        await tgCall(env, 'answerCallbackQuery', { callback_query_id: cb.id });

        if (data.startsWith('reg_year_')) {
          const state = await getState(env, tgId);
          if (!state || state.step !== 'ACADEMIC_YEAR') return new Response('OK');

          const year = data.replace('reg_year_', '');
          await setState(env, tgId, 'DEPARTMENT', { ...state.data, academic_year: year });

          const inline_keyboard = Object.entries(DEPARTMENTS).map(([key, label]) => [
            { text: label, callback_data: `reg_dept_${key}` }
          ]);

          await tgCall(env, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: '🏢 اختر **التخصص / اللجنة** التي انضممت إليها في Hult Prize BATU:',
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard }
          });
          return new Response('OK');
        }

        if (data.startsWith('reg_dept_')) {
          const state = await getState(env, tgId);
          if (!state || state.step !== 'DEPARTMENT') return new Response('OK');

          const department = data.replace('reg_dept_', '');
          const { full_name, phone, academic_year } = state.data;
          await clearState(env, tgId);

          const inserted = await sbFetch(env, 'hp_users', {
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

          await tgCall(env, 'editMessageText', {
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

          await tgCall(env, 'sendMessage', {
            chat_id: chatId,
            text: 'القائمة السفلية جاهزة دائماً لطلب الـ ID أو تحديث الحالة 👇',
            reply_markup: getMainKeyboard(newUser, tgId, OWNER_ID)
          });

          const admins = await sbFetch(env, 'hp_users?role=in.(admin,owner)&status=eq.active&select=telegram_id');
          const notifyIds = new Set([OWNER_ID, ...(admins || []).map(a => a.telegram_id)]);

          for (const adminId of notifyIds) {
            if (!adminId) continue;
            await tgCall(env, 'sendMessage', {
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

        if (data.startsWith('approve_') && data.endsWith('_member')) {
          const admin = await getUser(env, tgId);
          if (!isAdminOrOwner(admin, tgId, OWNER_ID)) return new Response('OK');

          const targetId = Number(data.split('_')[1]);
          const updated = await sbFetch(env, `hp_users?telegram_id=eq.${targetId}`, {
            method: 'PATCH',
            body: JSON.stringify({ role: 'member', status: 'active' })
          });

          if (updated && updated[0]) {
            const u = updated[0];
            await tgCall(env, 'editMessageText', {
              chat_id: chatId,
              message_id: messageId,
              text: `✅ تم تفعيل **${u.full_name}** كـ **Member** في **${DEPARTMENTS[u.department]}**.`,
              parse_mode: 'Markdown'
            });

            await tgCall(env, 'sendMessage', {
              chat_id: targetId,
              text:
                `🎉 **تم تفعيل حسابك في Hult Prize BATU!**\n` +
                `• **الرتبة:** عضو (Member)\n` +
                `• **التخصص:** ${DEPARTMENTS[u.department]}\n\n` +
                `تم تحديث القائمة بالأسفل 👇`,
              parse_mode: 'Markdown',
              reply_markup: getMainKeyboard(u, targetId, OWNER_ID)
            });
          }
          return new Response('OK');
        }

        if (data.startsWith('promote_')) {
          const admin = await getUser(env, tgId);
          if (!isAdminOrOwner(admin, tgId, OWNER_ID)) return new Response('OK');

          const [, targetIdStr, newRole] = data.split('_');
          const targetId = Number(targetIdStr);

          if (['head', 'admin'].includes(newRole)) {
            const teamName = newRole === 'head' ? 'Department Head' : 'High Board';
            const updated = await sbFetch(env, `hp_users?telegram_id=eq.${targetId}`, {
              method: 'PATCH',
              body: JSON.stringify({ role: newRole, team_name: teamName, status: 'active' })
            });

            if (updated && updated[0]) {
              const u = updated[0];
              await tgCall(env, 'editMessageText', {
                chat_id: chatId,
                message_id: messageId,
                text: `✅ تم تفعيل/ترقية **${u.full_name}** إلى **${ROLES_AR[newRole]}**.`,
                parse_mode: 'Markdown'
              });

              await tgCall(env, 'sendMessage', {
                chat_id: targetId,
                text:
                  `🎉 **مبروك يا ${u.full_name}!**\n\n` +
                  `تم ترقيتك لرتبة **${ROLES_AR[newRole]}** في تخصص **${DEPARTMENTS[u.department]}**.\n` +
                  `تم فتح صلاحياتك الجديدة في القائمة بالأسفل 👇`,
                parse_mode: 'Markdown',
                reply_markup: getMainKeyboard(u, targetId, OWNER_ID)
              });
            }
            return new Response('OK');
          }

          await setState(env, tgId, 'PROMOTE_TEAM_NAME', { targetId, newRole });
          await tgCall(env, 'sendMessage', {
            chat_id: chatId,
            text: `اكتب الآن **اسم التيم** الذي سيتولاه هذا العضو كـ **${ROLES_AR[newRole]}** (مثال: Team A أو Team 1):`,
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(admin, tgId, OWNER_ID)
          });
          return new Response('OK');
        }

        if (data.startsWith('reject_')) {
          const admin = await getUser(env, tgId);
          if (!isAdminOrOwner(admin, tgId, OWNER_ID)) return new Response('OK');

          const targetId = Number(data.replace('reject_', ''));
          await sbFetch(env, `hp_users?telegram_id=eq.${targetId}`, { method: 'DELETE' });
          await tgCall(env, 'editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text: `❌ تم رفض وحذف الطلب الخاص بالـ ID: \`${targetId}\`.`,
            parse_mode: 'Markdown'
          });
          return new Response('OK');
        }

        return new Response('OK');
      }

      // 2. معالجة الرسائل النصية والزراير الدائمة
      if (update.message && update.message.text) {
        const msg = update.message;
        const tgId = msg.from.id;
        const chatId = msg.chat.id;
        const text = msg.text.trim();

        if (text === '/start') {
          await clearState(env, tgId);
          let user = await getUser(env, tgId);

          if (!user && tgId === OWNER_ID) {
            const inserted = await sbFetch(env, 'hp_users', {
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
              await tgCall(env, 'sendMessage', {
                chat_id: chatId,
                text: '⛔ تم إيقاف حسابك مؤقتاً. تواصل مع الإدارة.',
                reply_markup: getMainKeyboard(user, tgId, OWNER_ID)
              });
              return new Response('OK');
            }
            if (user.status === 'pending') {
              await tgCall(env, 'sendMessage', {
                chat_id: chatId,
                text:
                  `أهلاً بك يا **${user.full_name}** 👋\n` +
                  `حسابك مسجل كـ **Member** في تخصص **${DEPARTMENTS[user.department] || user.department}** وفي انتظار تفعيل الإدارة.\n\n` +
                  `اضغط على زرار **🆔 الحصول على الـ ID الخاص بي** بالأسفل لإرساله للإدارة 👇`,
                parse_mode: 'Markdown',
                reply_markup: getMainKeyboard(user, tgId, OWNER_ID)
              });
              return new Response('OK');
            }

            await tgCall(env, 'sendMessage', {
              chat_id: chatId,
              text:
                `أهلاً بك في **Hult Prize BATU** 🚀\n` +
                `• **الاسم:** ${user.full_name}\n` +
                `• **التخصص:** ${DEPARTMENTS[user.department] || user.department}\n` +
                `• **الرتبة:** ${ROLES_AR[user.role]}\n` +
                `• **التيم:** ${user.team_name}`,
              parse_mode: 'Markdown',
              reply_markup: getMainKeyboard(user, tgId, OWNER_ID)
            });
            return new Response('OK');
          }

          await setState(env, tgId, 'FULL_NAME', {});
          await tgCall(env, 'sendMessage', {
            chat_id: chatId,
            text:
              'أهلاً بك في بوت **Hult Prize BATU** 🚀💜\n' +
              'لإتمام تسجيلك في التيم، من فضلك اكتب **اسمك الثلاثي** بالكامل:\n\n' +
              '*(الزراير ظاهرة بالأسفل في أي وقت لو احتجت الـ ID)*',
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(null, tgId, OWNER_ID)
          });
          return new Response('OK');
        }

        if (text === '🆔 الحصول على الـ ID الخاص بي' || text === '/id') {
          const user = await getUser(env, tgId);
          const statusText = !user
            ? 'قيد التسجيل أو غير مسجل بعد'
            : user.status === 'active'
            ? `مفعّل ✅ (${ROLES_AR[user.role]})`
            : 'في انتظار التفعيل ⏳';

          await tgCall(env, 'sendMessage', {
            chat_id: chatId,
            text:
              `🆔 **الـ ID الخاص بك (اضغط عليه للنسخ):**\n` +
              `\`${tgId}\`\n\n` +
              `• **اليوزر:** ${msg.from.username ? '@' + msg.from.username : 'لا يوجد'}\n` +
              `• **الحالة:** ${statusText}`,
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(user, tgId, OWNER_ID)
          });
          return new Response('OK');
        }

        if (text === '🔄 تحديث حالة الحساب') {
          const user = await getUser(env, tgId);
          if (!user) {
            await tgCall(env, 'sendMessage', {
              chat_id: chatId,
              text: 'لم يكتمل تسجيلك بعد. أرسل اسمك الثلاثي أو اضغط /start للبدء.',
              reply_markup: getMainKeyboard(null, tgId, OWNER_ID)
            });
            return new Response('OK');
          }
          if (user.status === 'active') {
            await tgCall(env, 'sendMessage', {
              chat_id: chatId,
              text: `✅ تم تفعيل حسابك بنجاح!\nالرتبة: **${ROLES_AR[user.role]}**\nالتخصص: **${DEPARTMENTS[user.department]}**`,
              parse_mode: 'Markdown',
              reply_markup: getMainKeyboard(user, tgId, OWNER_ID)
            });
          } else {
            await tgCall(env, 'sendMessage', {
              chat_id: chatId,
              text: '⏳ حسابك ما زال في انتظار تفعيل الأدمن أو الأونر.',
              reply_markup: getMainKeyboard(user, tgId, OWNER_ID)
            });
          }
          return new Response('OK');
        }

        if (text === '👤 بياناتي ورتبتي') {
          const user = await getUser(env, tgId);
          if (!user || user.status !== 'active') return new Response('OK');

          await tgCall(env, 'sendMessage', {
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
            reply_markup: getMainKeyboard(user, tgId, OWNER_ID)
          });
          return new Response('OK');
        }

        if (text === '👥 عرض نطاق فريقي') {
          const user = await getUser(env, tgId);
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

          const members = await sbFetch(env, `${query}&order=role.asc`);
          if (!members || members.length === 0) {
            await tgCall(env, 'sendMessage', {
              chat_id: chatId,
              text: 'لا يوجد أعضاء مسجلون في نطاقك حالياً.',
              reply_markup: getMainKeyboard(user, tgId, OWNER_ID)
            });
            return new Response('OK');
          }

          const list = members
            .map((m, i) => `${i + 1}. **${m.full_name}** | ${ROLES_AR[m.role]} | تيم: ${m.team_name} | 📞 ${m.phone}`)
            .join('\n');

          await tgCall(env, 'sendMessage', {
            chat_id: chatId,
            text: `👥 **الأعضاء في نطاق صلاحياتك (${members.length}):**\n\n${list}`,
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(user, tgId, OWNER_ID)
          });
          return new Response('OK');
        }

        if (text === '⏳ طلبات الانتظار') {
          const admin = await getUser(env, tgId);
          if (!isAdminOrOwner(admin, tgId, OWNER_ID)) return new Response('OK');

          const pendingUsers = await sbFetch(env, 'hp_users?status=eq.pending&limit=10');
          if (!pendingUsers || pendingUsers.length === 0) {
            await tgCall(env, 'sendMessage', {
              chat_id: chatId,
              text: '✅ لا توجد طلبات معلّقة حالياً.',
              reply_markup: getMainKeyboard(admin, tgId, OWNER_ID)
            });
            return new Response('OK');
          }

          for (const u of pendingUsers) {
            await tgCall(env, 'sendMessage', {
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
          const admin = await getUser(env, tgId);
          if (!isAdminOrOwner(admin, tgId, OWNER_ID)) return new Response('OK');

          await setState(env, tgId, 'PROMOTE_ASK_ID', {});
          await tgCall(env, 'sendMessage', {
            chat_id: chatId,
            text: 'أرسل الآن **الـ Telegram ID** الخاص بالعضو المراد تفعيله أو ترقيته:',
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(admin, tgId, OWNER_ID)
          });
          return new Response('OK');
        }

        if (text === '📊 إحصائيات التخصصات') {
          const admin = await getUser(env, tgId);
          if (!isAdminOrOwner(admin, tgId, OWNER_ID)) return new Response('OK');

          const all = await sbFetch(env, 'hp_users?select=department,status');
          if (!all) return new Response('OK');

          const lines = Object.keys(DEPARTMENTS).map(dept => {
            const activeCount = all.filter(u => u.department === dept && u.status === 'active').length;
            const pendingCount = all.filter(u => u.department === dept && u.status === 'pending').length;
            return `• **${DEPARTMENTS[dept]}**: ${activeCount} مفعّل | ${pendingCount} انتظار`;
          });

          await tgCall(env, 'sendMessage', {
            chat_id: chatId,
            text: `📊 **إحصائيات التخصصات في Hult Prize BATU:**\n\n${lines.join('\n')}`,
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(admin, tgId, OWNER_ID)
          });
          return new Response('OK');
        }

        // خطوات المحادثة التفاعلية
        const state = await getState(env, tgId);
        if (!state) return new Response('OK');

        if (state.step === 'FULL_NAME') {
          const parts = text.split(/\s+/).filter(Boolean);
          if (parts.length < 2) {
            await tgCall(env, 'sendMessage', {
              chat_id: chatId,
              text: '⚠️ من فضلك اكتب اسمك الثلاثي بشكل صحيح:',
              reply_markup: getMainKeyboard(null, tgId, OWNER_ID)
            });
            return new Response('OK');
          }
          await setState(env, tgId, 'PHONE', { full_name: text });
          await tgCall(env, 'sendMessage', {
            chat_id: chatId,
            text: '📱 ممتاز! اكتب الآن **رقم تليفونك** (يفضل عليه واتساب):',
            parse_mode: 'Markdown',
            reply_markup: getMainKeyboard(null, tgId, OWNER_ID)
          });
          return new Response('OK');
        }

        if (state.step === 'PHONE') {
          if (!/^[0-9+]{10,15}$/.test(text)) {
            await tgCall(env, 'sendMessage', {
              chat_id: chatId,
              text: '⚠️ رقم التليفون غير صحيح، اكتب الرقم بالأرقام فقط (مثال: 01012345678):',
              reply_markup: getMainKeyboard(null, tgId, OWNER_ID)
            });
            return new Response('OK');
          }
          await setState(env, tgId, 'ACADEMIC_YEAR', { ...state.data, phone: text });
          await tgCall(env, 'sendMessage', {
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
            await tgCall(env, 'sendMessage', { chat_id: chatId, text: '⚠️ أرسل رقم ID صحيح:' });
            return new Response('OK');
          }

          const targetUser = await getUser(env, targetId);
          await clearState(env, tgId);

          if (!targetUser) {
            await tgCall(env, 'sendMessage', {
              chat_id: chatId,
              text: '❌ هذا الـ ID غير مسجل في البوت بعد. اطلب منه يضغط /start الأول.'
            });
            return new Response('OK');
          }

          await tgCall(env, 'sendMessage', {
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
          await clearState(env, tgId);

          const updated = await sbFetch(env, `hp_users?telegram_id=eq.${targetId}`, {
            method: 'PATCH',
            body: JSON.stringify({ role: newRole, team_name: teamName, status: 'active' })
          });

          if (updated && updated[0]) {
            const u = updated[0];
            await tgCall(env, 'sendMessage', {
              chat_id: chatId,
              text: `✅ تم تحديث رتبة **${u.full_name}** إلى **${ROLES_AR[newRole]}** (تيم: ${teamName}).`,
              parse_mode: 'Markdown'
            });

            await tgCall(env, 'sendMessage', {
              chat_id: targetId,
              text:
                `🎉 **مبروك يا ${u.full_name}!**\n\n` +
                `تم تفعيل / ترقية حسابك في **Hult Prize BATU**:\n` +
                `• **الرتبة الجديدة:** ${ROLES_AR[newRole]}\n` +
                `• **التخصص:** ${DEPARTMENTS[u.department]}\n` +
                `• **التيم:** ${teamName}\n\n` +
                `تم فتح صلاحياتك الجديدة في القائمة بالأسفل 👇`,
              parse_mode: 'Markdown',
              reply_markup: getMainKeyboard(u, targetId, OWNER_ID)
            });
          }
          return new Response('OK');
        }
      }
    } catch (err) {
      console.error(err);
      try {
        const update = await request.clone().json();
        const chatId = update?.message?.chat?.id || update?.callback_query?.message?.chat?.id;
        if (chatId) {
          await tgCall(env, 'sendMessage', {
            chat_id: chatId,
            text: `⚠️ حدث خطأ أثناء المعالجة: ${err.message}`
          });
        }
      } catch (_) {}
    }

    return new Response('OK', { status: 200 });
  }
};
