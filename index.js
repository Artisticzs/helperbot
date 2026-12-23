'use strict';

const fs = require('node:fs');
const path = require('node:path');

const EXIT_CONFIG_ERROR = 78;

const nodeMajor = Number(process.versions.node.split('.')[0]);
if (nodeMajor < 22) {
  console.error(`Node.js ${process.versions.node} is too old. Install Node.js 22 or newer (LTS) and try again.`);
  process.exit(EXIT_CONFIG_ERROR);
}

const {
  Client,
  Events,
  GatewayIntentBits,
  ChannelType,
  OverwriteType,
  PermissionFlagsBits,
  MessageFlags,
} = require('discord.js');

try {
  process.loadEnvFile(path.join(__dirname, '.env'));
} catch (err) {
  if (err.code !== 'ENOENT') {
    console.error(`Could not read .env: ${err.message}`);
    process.exit(EXIT_CONFIG_ERROR);
  }
}

const env = (name) => (process.env[name] || '').trim();
const splitList = (value) => (value || '').split(',').map((item) => item.trim().replace(/^["']+|["']+$/g, '').trim()).filter(Boolean);
const isDiscordId = (value) => /^\d{17,20}$/.test(value);

const problems = [];

let closePattern = /ticket closed/i;
if (env('CLOSE_MESSAGE_PATTERN')) {
  try {
    closePattern = new RegExp(env('CLOSE_MESSAGE_PATTERN'), 'i');
  } catch {
    problems.push('CLOSE_MESSAGE_PATTERN is not a valid pattern. Leave it empty to use the default.');
  }
}

const maxUploadMb = env('MAX_UPLOAD_MB') ? Number(env('MAX_UPLOAD_MB')) : 0;
if (Number.isNaN(maxUploadMb) || maxUploadMb < 0) problems.push('MAX_UPLOAD_MB must be a number such as 10, or empty.');

const config = {
  token: env('DISCORD_TOKEN'),
  ticketParentIds: new Set(splitList(process.env.TICKET_CATEGORY_IDS)),
  namePrefix: env('TICKET_NAME_PREFIX').toLowerCase(),
  transcriptChannelId: env('TRANSCRIPT_CHANNEL_ID'),
  formLabels: (env('FORM_LABELS') || 'Reported User:|Main Reason:|More Details:').split('|').map((l) => l.trim()).filter(Boolean),
  maxUploadMb,
  closePattern,
  bugChannelIds: splitList(process.env.BUG_CHANNEL_ID),
  bugCooldownSeconds: env('BUG_COOLDOWN_SECONDS') ? Number(env('BUG_COOLDOWN_SECONDS')) : 60,
  bugStaffRoleIds: splitList(process.env.BUG_STAFF_ROLE_IDS),
  privateBugChannelIds: splitList(process.env.PRIVATE_BUG_CHANNEL_IDS),
  bugStaffChannelId: splitList(process.env.BUG_STAFF_CHANNEL_ID)[0] ?? '',
  commandOnlyChannelIds: splitList(process.env.COMMAND_ONLY_CHANNEL_IDS),
  creatorRoleIds: splitList(process.env.CREATOR_ROLE_IDS),
  videoPingRoleId: splitList(process.env.VIDEO_PING_ROLE_ID || process.env.EVENT_PING_ROLE_ID)[0] ?? '',
  videoPingChannelIds: splitList(process.env.VIDEO_PING_CHANNEL_IDS),
  videoPingCooldownSeconds: env('VIDEO_PING_COOLDOWN_SECONDS') ? Number(env('VIDEO_PING_COOLDOWN_SECONDS')) : 60,
  appealCategoryIds: {
    gameban: splitList(process.env.APPEAL_GAME_BAN_CATEGORY_ID)[0] ?? '',
    gamewarn: splitList(process.env.APPEAL_GAME_WARNING_CATEGORY_ID)[0] ?? '',
    discordban: splitList(process.env.APPEAL_DISCORD_BAN_CATEGORY_ID)[0] ?? '',
    discordwarn: splitList(process.env.APPEAL_DISCORD_WARNING_CATEGORY_ID)[0] ?? '',
  },
  appealStaffRoleIds: splitList(process.env.APPEAL_STAFF_ROLE_IDS),
  appealPingRoleId: splitList(process.env.APPEAL_PING_ROLE_ID)[0] ?? '',
  appealLogChannelId: splitList(process.env.APPEAL_LOG_CHANNEL_ID)[0] ?? '',
  appealTranscriptChannelId: splitList(process.env.APPEAL_TRANSCRIPT_CHANNEL_ID)[0] ?? '',
};
const filesEnabled = config.transcriptChannelId !== '';
const bugEnabled = config.bugChannelIds.length > 0;
const commandOnlyEnabled = config.commandOnlyChannelIds.length > 0;
const videoPingEnabled = config.creatorRoleIds.length > 0 || config.videoPingRoleId !== '';
const appealsEnabled =
  config.appealStaffRoleIds.length > 0 ||
  [config.appealPingRoleId, config.appealLogChannelId, config.appealTranscriptChannelId, ...Object.values(config.appealCategoryIds)].some(Boolean);
if (bugEnabled) {
  if (Number.isNaN(config.bugCooldownSeconds) || config.bugCooldownSeconds < 0) problems.push('BUG_COOLDOWN_SECONDS must be a number of seconds, such as 60.');
  if (config.privateBugChannelIds.length > 0 && !config.bugStaffChannelId) {
    problems.push('PRIVATE_BUG_CHANNEL_IDS is set, but BUG_STAFF_CHANNEL_ID is empty. Set BUG_STAFF_CHANNEL_ID to the staff-only channel that should get those reports.');
  }
  if (splitList(process.env.BUG_STAFF_CHANNEL_ID).length > 1) problems.push('BUG_STAFF_CHANNEL_ID takes one channel ID, not a list.');
}

if (!config.token) problems.push('DISCORD_TOKEN is empty (Developer Portal -> your app -> Bot -> Reset Token).');
if (!filesEnabled && !bugEnabled && !videoPingEnabled && !appealsEnabled) {
  problems.push(
    'Every feature is off. Set at least one: TRANSCRIPT_CHANNEL_ID turns on /ticket-files, BUG_CHANNEL_ID turns on /bug, ' +
      'VIDEO_PING_ROLE_ID with CREATOR_ROLE_IDS turns on /video-ping, and the APPEAL_ settings turn on the appeal tickets.',
  );
}
if (videoPingEnabled) {
  if (config.creatorRoleIds.length === 0) problems.push('CREATOR_ROLE_IDS is empty. Set it to the content creator role, the one that may use /video-ping.');
  if (!config.videoPingRoleId) problems.push('VIDEO_PING_ROLE_ID is empty. Set it to the role that /video-ping pings.');
  if (splitList(process.env.VIDEO_PING_ROLE_ID).length > 1) problems.push('VIDEO_PING_ROLE_ID takes one role ID, not a list.');
  if (Number.isNaN(config.videoPingCooldownSeconds) || config.videoPingCooldownSeconds < 0) problems.push('VIDEO_PING_COOLDOWN_SECONDS must be a number of seconds, such as 60.');
}
if (appealsEnabled) {
  if (!config.appealCategoryIds.gameban) problems.push('APPEAL_GAME_BAN_CATEGORY_ID is empty. Appeal tickets need a category for each type.');
  if (!config.appealCategoryIds.gamewarn) problems.push('APPEAL_GAME_WARNING_CATEGORY_ID is empty. Appeal tickets need a category for each type.');
  if (!config.appealCategoryIds.discordban) problems.push('APPEAL_DISCORD_BAN_CATEGORY_ID is empty. Appeal tickets need a category for each type.');
  if (!config.appealCategoryIds.discordwarn) problems.push('APPEAL_DISCORD_WARNING_CATEGORY_ID is empty. Appeal tickets need a category for each type.');
  if (config.appealStaffRoleIds.length === 0) problems.push('APPEAL_STAFF_ROLE_IDS is empty. Set it to the roles that may see and close appeal tickets.');
  if (splitList(process.env.APPEAL_TRANSCRIPT_CHANNEL_ID).length > 1) problems.push('APPEAL_TRANSCRIPT_CHANNEL_ID takes one channel ID, not a list.');
  if (splitList(process.env.APPEAL_LOG_CHANNEL_ID).length > 1) problems.push('APPEAL_LOG_CHANNEL_ID takes one channel ID, not a list.');
  if (splitList(process.env.APPEAL_PING_ROLE_ID).length > 1) problems.push('APPEAL_PING_ROLE_ID takes one role ID, not a list.');
  if (config.appealPingRoleId && config.appealStaffRoleIds.includes(config.appealPingRoleId)) {
    problems.push('APPEAL_PING_ROLE_ID is also in APPEAL_STAFF_ROLE_IDS. Make a separate role for it: the button takes this role away again when a moderator turns pings off.');
  }
}
if (filesEnabled && config.ticketParentIds.size === 0) {
  problems.push('TICKET_CATEGORY_IDS is empty (right-click the ticket category -> Copy Category ID). /ticket-files needs it.');
}
const idsToCheck = [...config.ticketParentIds];
if (filesEnabled) idsToCheck.push(config.transcriptChannelId);
if (bugEnabled) idsToCheck.push(...config.bugChannelIds, ...config.bugStaffRoleIds);
idsToCheck.push(...config.privateBugChannelIds);
if (config.bugStaffChannelId) idsToCheck.push(config.bugStaffChannelId);
idsToCheck.push(...config.commandOnlyChannelIds);
idsToCheck.push(...config.creatorRoleIds, ...config.videoPingChannelIds, ...config.appealStaffRoleIds);
idsToCheck.push(...[config.videoPingRoleId, config.appealPingRoleId, config.appealLogChannelId, config.appealTranscriptChannelId, ...Object.values(config.appealCategoryIds)].filter(Boolean));
for (const id of idsToCheck) {
  if (!isDiscordId(id)) problems.push(`"${id}" is not a Discord ID. IDs are 17-20 digits: turn on Developer Mode and use "Copy ID".`);
}
if (problems.length > 0) {
  console.error(`Fix these settings in .env, then start again:\n  - ${problems.join('\n  - ')}`);
  process.exit(EXIT_CONFIG_ERROR);
}

const STATE_FILE = path.join(process.env.RAILWAY_VOLUME_MOUNT_PATH || __dirname, 'state.json');

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

const state = loadState();
state.tickets ??= {};
state.appealCounts ??= {};
state.appealTranscripts ??= {};
for (const record of Object.values(state.tickets)) {
  delete record.items;
  record.copiedIds ??= [];
  record.files ??= 0;
  record.links ??= 0;
  record.notCopied ??= 0;
}

function saveState() {
  try {
    fs.writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
  } catch (err) {
    console.warn(`Could not save ${STATE_FILE}: ${err.message}`);
  }
}

const DISCORD_EPOCH_MS = 1420070400000n;
const idToTimestampMs = (id) => Number((BigInt(id) >> 22n) + DISCORD_EPOCH_MS);
const isNewer = (id, thanId) => BigInt(id) > BigInt(thanId);

const toMb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;
const discordTime = (ms) => `<t:${Math.floor(ms / 1000)}:f>`;
const escapeMd = (text) => String(text).replace(/([\\*_~`|>])/g, '\\$1');

const CHANNEL_OBFUSCATED = 1 << 17;
function isHidden(channel) {
  const flags = Number(channel?.flags?.bitfield ?? 0);
  return channel?.name === '___hidden___' || (flags & CHANNEL_OBFUSCATED) !== 0;
}

const TICKET_CHANNEL_TYPES = new Set([ChannelType.GuildText, ChannelType.PrivateThread, ChannelType.PublicThread]);

function looksLikeTicket(channel) {
  if (!channel?.guild || !TICKET_CHANNEL_TYPES.has(channel.type)) return false;
  if (!config.ticketParentIds.has(channel.parentId)) return false;
  if (config.namePrefix && !isHidden(channel) && !channel.name.toLowerCase().startsWith(config.namePrefix)) return false;
  return true;
}

const intents = [GatewayIntentBits.Guilds];
if (filesEnabled || commandOnlyEnabled) intents.push(GatewayIntentBits.GuildMessages);
if (filesEnabled) intents.push(GatewayIntentBits.MessageContent);
const REQUEST_TIMEOUT_MS = 5 * 60 * 1000;
const client = new Client({ intents, rest: { timeout: REQUEST_TIMEOUT_MS } });

async function findOpener(channel) {
  if (isHidden(channel) || !channel.permissionOverwrites) return null;
  for (const overwrite of channel.permissionOverwrites.cache.values()) {
    if (overwrite.type !== OverwriteType.Member) continue;
    if (!overwrite.allow.has(PermissionFlagsBits.ViewChannel)) continue;
    if (overwrite.id === client.user.id) continue;
    const user = await client.users.fetch(overwrite.id).catch(() => null);
    if (user && !user.bot) return user;
  }
  return null;
}

const MEDIA_EXTENSIONS = /\.(png|jpe?g|gif|webp|bmp|heic|avif|mp4|mov|m4v|webm|mkv|avi|wmv|flv|3gp)$/i;
const MEDIA_HOSTS = [
  'youtube.com', 'youtu.be', 'streamable.com', 'imgur.com', 'gyazo.com', 'prnt.sc', 'prntscr.com',
  'medal.tv', 'tiktok.com', 'vimeo.com', 'twitch.tv', 'drive.google.com', 'photos.app.goo.gl',
  'dropbox.com', 'mega.nz', 'outplayed.tv', 'tenor.com', 'giphy.com', 'cdn.discordapp.com', 'media.discordapp.net',
];

function findMediaLinks(text) {
  const found = new Set();
  for (const raw of (text || '').match(/https?:\/\/[^\s<>]+/gi) ?? []) {
    const url = raw.replace(/[)\]}>.,!?'"]+$/, '');
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    if (MEDIA_EXTENSIONS.test(parsed.pathname) || MEDIA_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) {
      found.add(url);
    }
  }
  return [...found];
}

function uploadLimitBytes(guild) {
  if (config.maxUploadMb > 0) return config.maxUploadMb * 1024 * 1024;
  const tier = guild?.premiumTier ?? 0;
  const mb = tier >= 3 ? 100 : tier === 2 ? 50 : 10;
  return mb * 1024 * 1024;
}

function registerTicket(channel) {
  const visibleName = isHidden(channel) ? null : channel.name;
  let record = state.tickets[channel.id];
  let changed = false;
  if (!record) {
    record = {
      name: visibleName ?? `ticket-${channel.id}`,
      nameKnown: Boolean(visibleName),
      openerName: null,
      threadId: null,
      headerId: null,
      copiedIds: [],
      files: 0,
      links: 0,
      notCopied: 0,
    };
    state.tickets[channel.id] = record;
    changed = true;
  } else if (!record.nameKnown && visibleName) {
    record.name = visibleName;
    record.nameKnown = true;
    changed = true;
  }
  if (changed) saveState();
  return record;
}

async function ensureTicket(channel) {
  const record = registerTicket(channel);
  if (!record.openerName && !record.openerChecked) {
    record.openerChecked = true;
    const opener = await findOpener(channel).catch(() => null);
    if (opener) record.openerName = opener.username;
    saveState();
  }
  return record;
}

const locks = new Map();
function withLock(key, task) {
  const run = (locks.get(key) ?? Promise.resolve()).then(task, task);
  locks.set(key, run.catch(() => {}));
  return run;
}

let transcriptIsForum = false;
async function getTranscriptChannel() {
  const channel = await client.channels.fetch(config.transcriptChannelId).catch(() => null);
  const isForum = channel?.type === ChannelType.GuildForum;
  if (!channel || !(isForum || channel.isTextBased?.())) {
    throw new Error(`the transcript channel (${config.transcriptChannelId}) was not found or is not a text or forum channel`);
  }
  transcriptIsForum = isForum;
  return channel;
}

function headerText(ticketId, record) {
  const ending = record.ending ?? '';
  const notCopied = record.notCopied ? ` · ${record.notCopied} too large to copy` : '';
  const where = record.headerLinksThread ? `copies in <#${record.threadId}>` : 'copies in the thread below';
  return (
    `📁 **${escapeMd(record.name)}** · opened by ${escapeMd(record.openerName ?? 'unknown')} · ticket ID ${ticketId}\n` +
    `${record.files} file(s) · ${record.links} link(s)${notCopied}${ending} · ${where}`
  );
}

async function locateThread(record) {
  if (!record.threadId) return { thread: null, status: 'none' };
  let thread;
  try {
    thread = await client.channels.fetch(record.threadId);
  } catch (err) {
    if (err.code === 10003) return { thread: null, status: 'deleted' };
    throw err;
  }
  return { thread, status: thread.parentId === config.transcriptChannelId ? 'ok' : 'elsewhere' };
}
async function fetchHeader(record) {
  const transcripts = await getTranscriptChannel();
  if (transcriptIsForum) return null;
  try {
    return await transcripts.messages.fetch(record.headerId);
  } catch (err) {
    if (err.code === 10008) return null;
    throw err;
  }
}

async function forgetCopies(record, { removeHeader = true } = {}) {
  if (removeHeader && record.headerId) {
    const header = await fetchHeader(record).catch(() => null);
    await header?.delete().catch(() => {});
  }
  Object.assign(record, { threadId: null, headerId: null, headerLinksThread: false, endId: null, copiedIds: [], files: 0, links: 0, notCopied: 0 });
  saveState();
}

async function checkCopies(ticketId, record) {
  await getTranscriptChannel();
  const previous = record.threadId;
  const { status } = await locateThread(record);
  if (status === 'deleted') {
    await forgetCopies(record);
    return { status: 'recopy', previous: null };
  }
  if (status === 'elsewhere') {
    await forgetCopies(record, { removeHeader: false });
    return { status: 'moved', previous };
  }
  if (status === 'ok' && !transcriptIsForum && record.headerId && !(await fetchHeader(record))) {
    const transcripts = await getTranscriptChannel();
    record.headerLinksThread = true;
    const header = await transcripts.send({ content: headerText(ticketId, record), allowedMentions: { parse: [] } });
    record.headerId = header.id;
    saveState();
    return { status: 'header', previous: null };
  }
  return { status: null, previous: null };
}

async function getThread(ticketId, record) {
  const transcripts = await getTranscriptChannel();
  const { thread: existing, status } = await locateThread(record);
  if (status === 'ok') return existing;
  if (status !== 'none') await forgetCopies(record, { removeHeader: status === 'deleted' });
  if (transcriptIsForum) return null;
  const header = await transcripts.send({ content: headerText(ticketId, record), allowedMentions: { parse: [] } });
  const thread = await header.startThread({ name: record.name.slice(0, 100), autoArchiveDuration: 10080 });
  record.threadId = thread.id;
  record.headerId = header.id;
  saveState();
  return thread;
}

async function updateHeader(ticketId, record) {
  if (!record.headerId) return;
  try {
    const header = await fetchHeader(record);
    if (!header) return;
    const text = headerText(ticketId, record);
    if (header.content === text) return;
    await header.edit({ content: text, allowedMentions: { parse: [] } });
  } catch (err) {
    console.warn(`Could not update the header of #${record.name}: ${err.message}`);
  }
}

async function fetchFile(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function groupForUpload(items, limit) {
  const groups = [];
  let current = [];
  let total = 0;
  for (const item of items) {
    if (current.length > 0 && (current.length === 10 || total + item.size > limit)) {
      groups.push(current);
      current = [];
      total = 0;
    }
    current.push(item);
    total += item.size;
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

async function forwardMessage(message, target) {
  if (typeof message.forward === 'function') return message.forward(target);
  return target.send({ messageReference: { messageId: message.id, channelId: message.channelId, guildId: message.guildId, type: 1 } });
}

async function copyMessage(message, record, run = null) {
  const none = { files: 0, links: 0, notCopied: 0 };
  if (!message.author || message.author.bot || record.copiedIds.includes(message.id)) return none;
  const attachments = [...message.attachments.values()];
  const links = findMediaLinks(message.content);
  if (attachments.length === 0 && links.length === 0) return none;

  const thread = await getThread(message.channelId, record);
  if (!thread) return none;
  if (run && !run.heading) {
    run.heading = await thread.send({ content: run.text, allowedMentions: { parse: [] } });
    for (const chunk of run.extra) await thread.send({ content: chunk, allowedMentions: { parse: [] } });
  }
  const limit = uploadLimitBytes(message.guild);
  const label = `**${escapeMd(record.name)}** · from ${escapeMd(message.author.username)}, ${discordTime(message.createdTimestamp)}`;
  const describe = (a) => `• ${escapeMd(a.name || 'file')} (${toMb(a.size ?? 0)})`;
  const forum = transcriptIsForum;
  const small = `-# from ${escapeMd(message.author.username)} · ${discordTime(message.createdTimestamp)}`;
  const result = { ...none };
  const notCopied = [];

  const downloaded = [];
  for (const a of attachments) {
    if ((a.size ?? 0) > limit) {
      notCopied.push({ attachment: a, reason: 'over the upload limit' });
      continue;
    }
    try {
      const buffer = await fetchFile(a.url);
      downloaded.push({ attachment: a, buffer, size: buffer.length });
    } catch (err) {
      console.error(`Could not download ${a.name} from #${record.name}: ${err.message}`);
      notCopied.push({ attachment: a, reason: 'could not download' });
    }
  }

  const sendGroup = async (group) => {
    await thread.send({
      content: forum ? small : `📎 ${label}\n${group.map((g) => describe(g.attachment)).join('\n')}`.slice(0, 2000),
      files: group.map((g) => ({ attachment: g.buffer, name: g.attachment.name || 'file' })),
      allowedMentions: { parse: [] },
    });
    result.files += group.length;
  };
  for (const group of groupForUpload(downloaded, limit)) {
    try {
      await sendGroup(group);
    } catch (err) {
      if (err.code === 40005 && group.length > 1) {
        for (const one of group) {
          try {
            await sendGroup([one]);
          } catch (singleErr) {
            notCopied.push({ attachment: one.attachment, reason: singleErr.code === 40005 ? 'over the upload limit' : 'copy failed' });
          }
        }
      } else {
        for (const one of group) notCopied.push({ attachment: one.attachment, reason: err.code === 40005 ? 'over the upload limit' : 'copy failed' });
        if (err.code !== 40005) console.error(`Could not copy files from #${record.name}: ${err.message}`);
      }
    }
  }

  if (notCopied.length > 0) {
    const lines = notCopied.map(({ attachment, reason }) => `${describe(attachment)}: ${reason}`);
    await thread.send({
      content: (forum
        ? `${small}\n⚠️ Too large to copy (upload limit ${toMb(limit)}), so the original message is forwarded below:\n${lines.join('\n')}`
        : `⚠️ ${label}\nCould not copy (upload limit ${toMb(limit)}), forwarding the original message instead:\n${lines.join('\n')}`
      ).slice(0, 2000),
      allowedMentions: { parse: [] },
    });
    await forwardMessage(message, thread).catch((err) => console.error(`Could not forward a message from #${record.name}: ${err.message}`));
    result.notCopied = notCopied.length;
  }

  if (links.length > 0) {
    const text = forum ? `${small}\n${links.join('\n')}` : `🔗 ${label}\n${links.join('\n')}`;
    await thread.send({ content: text.slice(0, 2000), allowedMentions: { parse: [] } });
    result.links = links.length;
  }

  record.copiedIds.push(message.id);
  record.files += result.files;
  record.links += result.links;
  record.notCopied += result.notCopied;
  saveState();
  return result;
}

async function openerFromWelcome(messages) {
  for (const message of messages.slice(0, 5)) {
    if (!message.author?.bot || message.author.id === client.user.id) continue;
    const mentioned = [...(message.mentions?.users?.values?.() ?? [])].find((user) => !user.bot);
    if (mentioned) return mentioned;
    const embedTexts = (message.embeds ?? []).flatMap((e) => [e.title, e.description, ...(e.fields ?? []).map((f) => f.value)]);
    for (const [, id] of [message.content, ...embedTexts].filter(Boolean).join('\n').matchAll(/<@!?(\d{17,20})>/g)) {
      const user = await client.users.fetch(id).catch(() => null);
      if (user && !user.bot) return user;
    }
  }
  return null;
}

async function copyHistory(channel, record, { maxMessages = 1000, note = null, noteBy = 'a moderator' } = {}) {
  const messages = [];
  let before = null;
  while (messages.length < maxMessages) {
    const page = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
    if (page.size === 0) break;
    for (const message of page.values()) {
      messages.push(message);
      if (!before || isNewer(before, message.id)) before = message.id;
    }
    if (page.size < 100) break;
  }
  messages.sort((a, b) => (isNewer(a.id, b.id) ? 1 : -1));
  if (!record.openerName) {
    const opener = await openerFromWelcome(messages);
    if (opener) {
      record.openerName = opener.username;
      saveState();
    }
  }
  await getTranscriptChannel();
  let run = null;
  if (transcriptIsForum) {
    const continued = record.copiedIds.length > 0;
    const answers = continued ? [] : formAnswers(messages);
    if (!continued && answers.length === 0 && config.formLabels.length > 0) {
      console.log(`No form answers found in #${record.name}. Layout of its first bot messages: ${describeBotMessages(messages)}`);
    }
    const form = formLines(answers);
    const longest = { files: 9999, links: 9999, notCopied: 9999 };
    const url = channel.url;
    const fits = forumHeading(channel.id, record, { total: longest, form, continued, url }).length <= 2000;
    run = { form: fits ? form : [], extra: fits ? [] : chunkLines(form, 1880).map((chunk) => colorBox([chunk])), continued, url, heading: null };
    run.text = forumHeading(channel.id, record, { form: run.form, continued, url });
  }
  const total = { files: 0, links: 0, notCopied: 0 };
  for (const message of messages) {
    const r = await withLock(channel.id, () => copyMessage(message, record, run));
    total.files += r.files;
    total.links += r.links;
    total.notCopied += r.notCopied;
  }
  if (run?.heading) {
    await run.heading
      .edit({ content: forumHeading(channel.id, record, { total, form: run.form, continued: run.continued, url: run.url }), allowedMentions: { parse: [] } })
      .catch((err) => console.warn(`Could not update the heading for #${record.name}: ${err.message}`));
  }
  let noted = false;
  if (transcriptIsForum && record.threadId && (run?.heading || note)) {
    const thread = await client.channels.fetch(record.threadId).catch(() => null);
    if (thread) {
      const summary = note ? `📝 **Summary** · by ${escapeMd(noteBy)}\n${note}` : null;
      if (run?.heading) {
        try {
          const closing = await thread.send({ content: [summary, forumEnd(record)].filter(Boolean).join('\n'), allowedMentions: { parse: [] } });
          record.endId = closing.id;
          saveState();
          noted = summary ? 'block' : false;
        } catch (err) {
          console.warn(`Could not add the closing line for #${record.name}: ${err.message}`);
        }
      } else if (await addToLastBlock(thread, record, summary)) {
        noted = 'block';
      } else {
        const own = await thread.send({
          content: `📝 **${ticketLink(record, channel.url)}** · summary by ${escapeMd(noteBy)}\n${note}\n${forumEnd(record)}`,
          allowedMentions: { parse: [] },
        });
        record.endId = own.id;
        saveState();
        noted = 'own';
      }
    }
  }
  if (total.files + total.links + total.notCopied > 0) await withLock(channel.id, () => updateHeader(channel.id, record));
  return { ...total, noted };
}

const forumEnd = (record) => `-# 🔚 End of ${escapeMd(record.name)}`;

async function findClosing(thread, record) {
  const isClosing = (m) => m?.author?.id === client.user.id && String(m.content ?? '').split('\n').at(-1) === forumEnd(record);
  if (record.endId) {
    const known = await thread.messages.fetch(record.endId).catch(() => null);
    if (isClosing(known)) return known;
  }
  let before;
  for (let page = 0; page < 3; page += 1) {
    const batch = await thread.messages.fetch({ limit: 100, ...(before ? { before } : {}) }).catch(() => null);
    if (!batch || batch.size === 0) return null;
    const newestFirst = [...batch.values()].sort((a, b) => (isNewer(a.id, b.id) ? -1 : 1));
    const found = newestFirst.find(isClosing);
    if (found) return found;
    before = newestFirst.at(-1).id;
    if (batch.size < 100) return null;
  }
  return null;
}

async function addToLastBlock(thread, record, summary) {
  const closing = await findClosing(thread, record);
  if (!closing) return false;
  const lines = String(closing.content).split('\n');
  const end = lines.pop();
  const content = [...lines, summary, end].join('\n');
  if (content.length > 2000) return false;
  try {
    if (thread.archived) await thread.setArchived(false);
    await closing.edit({ content, allowedMentions: { parse: [] } });
    record.endId = closing.id;
    saveState();
    return true;
  } catch (err) {
    console.warn(`Could not add the summary to the last block of #${record.name}: ${err.message}`);
    return false;
  }
}
function forumHeading(ticketId, record, { total = null, form = [], continued = false, url = null } = {}) {
  const opened = discordTime(idToTimestampMs(ticketId));
  const name = ticketLink(record, url);
  const title = `📁 **${name}**${continued ? ' (more files)' : ''} · opened by ${escapeMd(record.openerName ?? 'unknown')} · ${opened}`;
  const notCopied = total?.notCopied ? ` · ${total.notCopied} too large to copy` : '';
  const counts = total ? ` · ${total.files} file(s) · ${total.links} link(s)${notCopied} below` : '';
  return [title, ...(form.length > 0 ? [colorBox(form)] : []), `-# ticket ID ${ticketId}${counts}`].join('\n');
}

function ticketLink(record, url) {
  return url ? `[${escapeMd(record.name)}](${url})` : escapeMd(record.name);
}

const ESC = '\u001b';
const LABEL_COLORS = [31, 33, 34, 32, 35, 36];
const boxSafe = (text) => String(text).replace(/\u001b/g, '').replace(/```/g, "'''");
function formLines(answers) {
  return config.formLabels
    .slice(0, answers.length)
    .map((label, i) => `${ESC}[2;${LABEL_COLORS[i % LABEL_COLORS.length]}m${boxSafe(label)}${ESC}[0m ${boxSafe(answers[i].answer)}`);
}
const colorBox = (lines) => `\`\`\`ansi\n${lines.join('\n')}\n\`\`\``;

function cleanBoxText(text) {
  return String(text ?? '')
    .replace(/```([\s\S]*?)```/g, (_, inner) => inner.trim())
    .replace(/`([^`\n]+)`/g, '$1')
    .trim();
}

function boxTexts(components, out = []) {
  for (const component of components ?? []) {
    const type = component.type ?? component.data?.type;
    if (type === 10) {
      const text = String(component.content ?? component.data?.content ?? '').trim();
      if (text) out.push(text);
    }
    if (component.components) boxTexts(component.components, out);
  }
  return out;
}

const BOX_PAIR = /\*\*([^*\n][^\n]*?)\*\*[ \t]*\n?\s*```([\s\S]*?)```/g;
function boxPairs(text) {
  const pairs = [];
  for (const [, question, answer] of String(text ?? '').matchAll(BOX_PAIR)) {
    if (answer.trim()) pairs.push({ question: question.trim(), answer: answer.trim() });
  }
  return pairs;
}

function formAnswers(messages) {
  const answers = [];
  for (const message of messages.slice(0, 10)) {
    if (!message.author?.bot || message.author.id === client.user.id) continue;
    answers.push(...boxPairs(message.content));
    for (const embed of message.embeds ?? []) {
      for (const field of embed.fields ?? []) {
        const answer = cleanBoxText(field.value);
        if (answer) answers.push({ question: String(field.name ?? '').trim(), answer });
      }
      answers.push(...boxPairs(embed.description));
    }
    for (const text of boxTexts(message.components)) answers.push(...boxPairs(text));
  }
  return answers;
}

function describeBotMessages(messages) {
  const bots = messages.slice(0, 10).filter((m) => m.author?.bot && m.author.id !== client.user.id).slice(0, 3);
  if (bots.length === 0) return 'none';
  return bots
    .map((m) => {
      const parts = [`content ${String(m.content ?? '').length} chars`];
      for (const e of m.embeds ?? []) parts.push(`embed (${e.fields?.length ?? 0} fields, description ${String(e.description ?? '').length} chars)`);
      for (const c of m.components ?? []) parts.push(`component type ${c.type ?? c.data?.type}`);
      return `[${parts.join(', ')}]`;
    })
    .join(' ');
}

function chunkLines(lines, max) {
  const chunks = [];
  let current = '';
  for (const line of lines.flatMap((l) => (l.length > max ? l.match(new RegExp(`[\\s\\S]{1,${max}}`, 'g')) : [l]))) {
    if (current && current.length + 1 + line.length > max) {
      chunks.push(current);
      current = '';
    }
    current = current ? `${current}\n${line}` : line;
  }
  if (current) chunks.push(current);
  return chunks;
}

let postCache = null;
async function forumPosts(forum) {
  if (postCache?.forumId === forum.id && Date.now() - postCache.at < 30_000) return postCache.posts;
  const found = new Map();
  const active = await forum.threads.fetchActive().catch(() => null);
  const archived = await forum.threads.fetchArchived({ type: 'public', limit: 100 }).catch(() => null);
  for (const post of [...(active?.threads?.values() ?? []), ...(archived?.threads?.values() ?? [])]) {
    if (post.parentId === forum.id) found.set(post.id, post);
  }
  const posts = [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
  postCache = { forumId: forum.id, at: Date.now(), posts };
  return posts;
}

async function findForumPost(forum, value) {
  const wanted = value.trim();
  if (isDiscordId(wanted)) {
    const post = await client.channels.fetch(wanted).catch(() => null);
    if (post?.parentId === forum.id) return post;
  }
  const matches = (await forumPosts(forum)).filter((post) => post.name.toLowerCase() === wanted.toLowerCase());
  return matches.length === 1 ? matches[0] : null;
}

async function autocompletePosts(interaction) {
  const focused = interaction.options.getFocused(true);
  const forum = await getTranscriptChannel().catch(() => null);
  if (focused.name !== 'post' || !forum || !transcriptIsForum) return interaction.respond([]);
  const typed = String(focused.value ?? '').trim().toLowerCase();
  const posts = (await forumPosts(forum)).filter((post) => post.name.toLowerCase().includes(typed));
  return interaction.respond(posts.slice(0, 25).map((post) => ({ name: post.name.slice(0, 100), value: post.id })));
}

async function noteTicketEnd(ticketId, how) {
  const record = state.tickets[ticketId];
  if (!record) return;
  record.ending = ` · ${how} ${discordTime(Date.now())}`;
  saveState();
  if (record.threadId) await updateHeader(ticketId, record);
}

function isCloseMessage(message) {
  const texts = [message.content, ...(message.embeds ?? []).flatMap((embed) => [embed.title, embed.description])];
  return texts.some((text) => text && config.closePattern.test(text));
}

async function handleTicketMessage(message) {
  const channel = message.channel;
  if (!state.tickets[channel.id] && !looksLikeTicket(channel)) return;
  await ensureTicket(channel);
  if (message.author.bot && message.author.id !== client.user.id && isCloseMessage(message)) {
    await withLock(channel.id, () => noteTicketEnd(channel.id, 'closed'));
  }
}

async function handleTicketGone(ticketId) {
  if (!state.tickets[ticketId]) return;
  await withLock(ticketId, async () => {
    await noteTicketEnd(ticketId, 'deleted');
    delete state.tickets[ticketId];
    saveState();
  });
  locks.delete(ticketId);
}

const FILES_COMMAND_NAME = 'ticket-files';
function filesCommand(isForum) {
  const options = [];
  if (isForum) {
    options.push({
      type: 3,
      name: 'post',
      description: "The forum post to put this ticket's files in (for example exploiters)",
      required: true,
      autocomplete: true,
    });
    options.push({
      type: 3,
      name: 'note',
      description: 'Your summary of the report, added under the files',
      required: false,
      maxLength: 1500,
    });
    options.push({
      type: 5,
      name: 'redo',
      description: 'Copy everything again as a new block (for example after deleting the old one)',
      required: false,
    });
  }
  options.push({
    type: 7,
    name: 'ticket',
    description: 'The ticket to copy from. Only needed when you run this outside the ticket',
    required: false,
    channelTypes: [ChannelType.GuildText, ChannelType.PublicThread, ChannelType.PrivateThread],
  });
  return {
    name: FILES_COMMAND_NAME,
    description: "Copy any of this ticket's files and media links that are not in the transcript channel yet",
    defaultMemberPermissions: PermissionFlagsBits.ManageMessages,
    contexts: [0],
    options,
  };
}

function notTicketReason(channel) {
  if (!TICKET_CHANNEL_TYPES.has(channel.type)) return 'it is not a text channel or thread';
  if (!config.ticketParentIds.has(channel.parentId)) {
    if (!channel.parentId) return 'it is not inside a category';
    const parent = channel.parent;
    const where = parent && !isHidden(parent) ? `"${parent.name}"` : 'a category';
    return (
      `it is in ${where} (ID ${channel.parentId}), which is not one of the ticket categories in TICKET_CATEGORY_IDS. ` +
      `If Ticket Tool keeps tickets there (for example claimed or closed ones), add ${channel.parentId} to TICKET_CATEGORY_IDS ` +
      'in .env (separate IDs with commas) and restart the bot'
    );
  }
  return (
    `its name does not start with TICKET_NAME_PREFIX ("${config.namePrefix}"). Ticket Tool renames claimed and closed ` +
    'tickets, so leave TICKET_NAME_PREFIX empty in .env and restart the bot'
  );
}

function notTicketHint(channel) {
  if (!TICKET_CHANNEL_TYPES.has(channel.type)) return null;
  if (!config.ticketParentIds.has(channel.parentId)) {
    return channel.parentId
      ? `If #${channel.name} is a ticket, add its category ID ${channel.parentId} to TICKET_CATEGORY_IDS in .env and restart the bot.`
      : null;
  }
  return `If #${channel.name} is a ticket, leave TICKET_NAME_PREFIX empty in .env and restart the bot.`;
}

async function runFilesCommand(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const picked = interaction.options.getChannel('ticket');
  const target = picked ? (client.channels.cache.get(picked.id) ?? (await client.channels.fetch(picked.id))) : interaction.channel;
  if (!target?.guild || typeof target.messages?.fetch !== 'function') {
    await interaction.editReply('Run this inside a ticket, or pick the ticket in the "ticket" option.');
    return;
  }
  if (!state.tickets[target.id] && !looksLikeTicket(target)) {
    if (!picked) {
      const hint = notTicketHint(target);
      await interaction.editReply(
        `You're not in a ticket channel, so nothing was copied. Run /ticket-files inside the ticket, or pick the ticket in the "ticket" option.` +
          (hint ? `\n-# ${hint}` : ''),
      );
      return;
    }
    await interaction.editReply(`#${target.name} is not a ticket channel: ${notTicketReason(target)}.`);
    return;
  }
  const record = await ensureTicket(target);
  const transcripts = await getTranscriptChannel();

  const postValue = transcriptIsForum ? interaction.options.getString?.('post')?.trim() : null;
  if (transcriptIsForum && !postValue) {
    await interaction.editReply(`Pick the post for #${record.name}'s files in the "post" option (for example exploiters). Nothing was copied.`);
    return;
  }
  let post = null;
  if (postValue) {
    post = await findForumPost(transcripts, postValue);
    if (!post) {
      await interaction.editReply(`I can't find a post called "${postValue}" in <#${transcripts.id}>. Pick one from the list.`);
      return;
    }
    if (post.locked && !post.permissionsFor?.(client.user)?.has(PermissionFlagsBits.ManageThreads)) {
      await interaction.editReply(`<#${post.id}> is locked, so I can't post in it. Unlock it, or give me the Manage Threads permission in <#${transcripts.id}>.`);
      return;
    }
  }

  const redo = transcriptIsForum && interaction.options.getBoolean?.('redo') === true;
  const { status, previous } = await withLock(target.id, async () => {
    const result = await checkCopies(target.id, record);
    if (redo && record.threadId) {
      const keep = record.threadId;
      await forgetCopies(record, { removeHeader: false });
      record.threadId = keep;
      saveState();
    }
    if (post && post.id !== record.threadId) {
      const before = record.threadId;
      if (before) await forgetCopies(record, { removeHeader: false });
      record.threadId = post.id;
      saveState();
      return before ? { status: 'switched', previous: before } : result;
    }
    return result;
  });
  if (transcriptIsForum && !record.threadId) {
    await interaction.editReply(
      status === 'recopy'
        ? `The post that had #${record.name}'s files was deleted. Pick a post in the "post" option to copy them again.`
        : `Pick the post for #${record.name}'s files in the "post" option (for example exploiters).`,
    );
    return;
  }

  const note = transcriptIsForum ? interaction.options.getString?.('note')?.trim() || null : null;
  const copied = await copyHistory(target, record, { note, noteBy: interaction.user?.username ?? 'a moderator' });
  const where = record.threadId ? `<#${record.threadId}>` : `<#${config.transcriptChannelId}>`;
  const total = copied.files + copied.links + copied.notCopied;
  let text;
  if (total === 0 && copied.noted === 'block') {
    text = `Nothing new to copy from #${record.name}, so I added your summary to the end of its block in ${where}.`;
  } else if (total === 0 && copied.noted) {
    text = `Nothing new to copy from #${record.name}, so I added your summary to ${where}.`;
  } else if (total === 0) {
    text = record.copiedIds.length > 0 ? `Everything in #${record.name} is already copied: ${where}` : `No files or media links found in #${record.name}.`;
    if (record.threadId) await withLock(target.id, () => updateHeader(target.id, record));
  } else {
    const extra = copied.notCopied > 0 ? `, and forwarded ${copied.notCopied} file(s) too large to copy` : '';
    text = `Copied ${copied.files} file(s) and ${copied.links} link(s) from #${record.name} to ${where}${extra}.`;
    if (redo) text = `Copied everything again: ${copied.files} file(s) and ${copied.links} link(s) from #${record.name} to ${where}${extra}.`;
    if (copied.noted) text += ' Your summary is under the files.';
  }
  if (status === 'header') text += ` Its header in <#${config.transcriptChannelId}> had been deleted, so I posted a new one.`;
  if (status === 'recopy' && total > 0) {
    text += ` Its old ${transcriptIsForum ? 'post' : 'thread'} had been deleted, so everything was copied again.`;
  }
  if ((status === 'moved' || status === 'switched') && previous && total > 0) text += ` Earlier copies are still in <#${previous}>.`;
  await interaction.editReply(text);
}

async function registerCommands(readyClient) {
  const byGuild = new Map();
  const add = (guildId, command) => byGuild.set(guildId, [...(byGuild.get(guildId) ?? []), command]);

  const guildIds = new Set();
  const ids = [...config.ticketParentIds];
  if (filesEnabled) ids.push(config.transcriptChannelId);
  if (bugEnabled) ids.push(...config.bugChannelIds);
  for (const id of ids) {
    const channel = readyClient.channels.cache.get(id);
    if (channel?.guild) guildIds.add(channel.guild.id);
  }
  for (const guildId of guildIds) {
    if (filesEnabled) add(guildId, filesCommand(transcriptIsForum));
    if (bugEnabled) add(guildId, bugCommand());
    if (bugEnabled) add(guildId, bugPanelCommand());
  }
  const videoGuild = videoPingEnabled ? videoPingGuild(readyClient) : null;
  if (videoGuild) add(videoGuild.id, videoPingCommand());
  const appealGuild = appealsEnabled ? appealsGuild(readyClient) : null;
  if (appealGuild) add(appealGuild.id, appealPanelCommand());
  if (appealGuild && config.appealPingRoleId) add(appealGuild.id, appealPingPanelCommand());
  if (appealGuild && config.appealTranscriptChannelId) add(appealGuild.id, transcriptCommand());

  for (const [guildId, commands] of byGuild) {
    const names = commands.map((c) => `/${c.name}`).join(' and ');
    const guild = readyClient.guilds.cache.get(guildId);
    try {
      await guild.commands.set(commands);
      console.log(`${names} ${commands.length === 1 ? 'is' : 'are'} ready in ${guild.name}.`);
    } catch (err) {
      console.error(`Could not add ${names} in ${guild?.name ?? guildId}: ${err.message}. Re-invite the bot with the link from the guide.`);
    }
  }
}

async function checkFileCopier(readyClient) {
  const transcripts = await getTranscriptChannel().catch(() => null);
  if (!transcripts) {
    console.warn(`Warning: TRANSCRIPT_CHANNEL_ID ${config.transcriptChannelId} is not a text or forum channel the bot can see.`);
  } else {
    const F = PermissionFlagsBits;
    const needed = transcriptIsForum
      ? [F.ViewChannel, F.SendMessagesInThreads, F.AttachFiles, F.EmbedLinks, F.ReadMessageHistory]
      : [F.ViewChannel, F.SendMessages, F.CreatePublicThreads, F.SendMessagesInThreads, F.AttachFiles, F.EmbedLinks, F.ReadMessageHistory];
    const perms = transcripts.permissionsFor?.(readyClient.user);
    if (perms && !perms.has(needed)) {
      console.warn(
        transcriptIsForum
          ? `Warning: in the forum #${transcripts.name} the bot needs View Channel, Send Messages in Posts, Attach Files, Embed Links and Read Message History.`
          : `Warning: in #${transcripts.name} the bot needs View Channel, Send Messages, Create Public Threads, ` +
              'Send Messages in Threads, Attach Files, Embed Links and Read Message History.',
      );
    }
    const where = transcriptIsForum ? `the post you pick in the forum #${transcripts.name}` : `threads in #${transcripts.name}`;
    console.log(`Ticket files: on. Staff copy files with /ticket-files; copies go to ${where} (upload limit ${toMb(uploadLimitBytes(transcripts.guild))}).`);
  }
}

async function forgetDeletedTickets(readyClient) {
  for (const ticketId of Object.keys(state.tickets)) {
    const channel = await readyClient.channels.fetch(ticketId).catch((err) => (err.code === 10003 ? null : undefined));
    if (channel === null) await handleTicketGone(ticketId);
  }
}

const BUG_COMMAND_NAME = 'bug';
const BUG_PANEL_COMMAND_NAME = 'bug-panel';
const BUG_STATUSES = {
  new: { label: 'New', color: 0x5865f2 },
  review: { label: 'Under Review', color: 0xfee75c },
  fixed: { label: 'Fixed', color: 0x57f287 },
  notabug: { label: 'Not a Bug', color: 0xed4245 },
};
const SEVERITIES = {
  major: { label: 'Major Bug', emoji: '🔴', description: 'Softlocks, out of bounds, weapons making you stuck: breaks the game' },
  minor: { label: 'Minor Bug', emoji: '🟡', description: "Fixes itself, or doesn't softlock or fully break the game" },
};
const bugCooldowns = new Map();

const short = (id, field, label, description) => ({ id, field, label, description, style: 1, max: 150 });
const long = (id, field, label, description) => ({ id, field, label, description, style: 2, max: 1000 });
const BUG_FORMS = [
  {
    name: 'Stuck / Softlock',
    questions: [
      short('q1', 'Stuck in', 'What were you stuck in or unable to do?', 'For example: could not move, could not vote, the round never ended'),
      short('q2', 'Where and when', 'Where were you, and when did it happen?', 'The map or room, and the part of the round (free time, investigation, trial…)'),
      long('q3', 'Right before it', 'What did you do right before it?', 'Step by step, so we can make it happen again'),
    ],
  },
  {
    name: 'Out of Bounds / Map',
    questions: [
      short('q1', 'Map and spot', 'Which map, and which spot?', 'For example: the gym, behind the bleachers'),
      short('q2', 'What happened', 'What happened there?', 'For example: fell through the floor, walked through a wall, got outside the map'),
      long('q3', 'How to get there', 'How did you get there?', 'Step by step, so we can find the spot'),
    ],
  },
  {
    name: 'Weapons & Items',
    questions: [
      short('q1', 'Weapon or item', 'Which weapon or item?', 'Its name as it shows in the game'),
      short('q2', 'What went wrong', 'What did it do wrong?', 'For example: no damage, made you stuck, disappeared, could not be picked up'),
      long('q3', 'Steps to replicate', 'How can we make it happen again?', 'Step by step: what you did with it, and when'),
    ],
  },
  {
    name: 'Murders & Investigations',
    questions: [
      short('q1', 'What went wrong', 'What went wrong?', 'For example: the body was not found, a clue could not be picked up, wrong evidence'),
      short('q2', 'Which part', 'At which part?', 'The murder, the body discovery or the investigation, and the room'),
      long('q3', 'What happened', 'What happened, step by step?', 'What you and the others did right before and after the bug'),
    ],
  },
  {
    name: 'Class Trials & Voting',
    questions: [
      short('q1', 'What went wrong', 'What went wrong in the trial?', 'For example: stuck on a debate, votes counted wrong, no execution'),
      short('q2', 'At which point', 'At which point of the trial?', 'The start, a debate, the voting, the results or the execution'),
      long('q3', 'What happened', 'What happened, step by step?', 'Who did what before the bug, so we can make it happen again'),
    ],
  },
  {
    name: 'Lag & Connection',
    questions: [
      short('q1', 'What lags', 'What lags or disconnects?', 'For example: moving, attacking, voting, the whole game'),
      short('q2', 'Device and connection', 'Your device and connection', 'For example: iPhone XR on Wi-Fi, PC on cable, Android on mobile data'),
      long('q3', 'When it happens', 'When does it happen?', 'Always, after a while, in some rooms or rounds? What were you doing?'),
    ],
  },
  {
    name: 'Loading & Joining',
    questions: [
      short('q1', 'Where it gets stuck', 'Where does it get stuck?', 'For example: the loading screen, joining a server, teleporting to a round'),
      short('q2', 'Device and connection', 'Your device and connection', 'For example: iPhone XR on Wi-Fi, PC on cable'),
      long('q3', 'What happens', 'What happens, step by step?', 'What you click and what you see, and how long you waited'),
    ],
  },
  {
    name: 'Settings & Menus',
    questions: [
      short('q1', 'Setting or menu', 'Which setting, menu or button?', 'Its name as it shows in the game'),
      short('q2', 'What goes wrong', 'What does it do wrong?', 'For example: does not save, does nothing, covers the screen'),
      long('q3', 'Steps to replicate', 'How can we make it happen again?', 'Step by step: what you click or change'),
    ],
  },
  {
    name: 'Data & Purchases',
    questions: [
      short('q1', 'What is missing', 'What is missing or wrong?', 'For example: a bought item, currency, wins or progress'),
      short('q2', 'When', 'When did you buy it or last have it?', 'The date and time, as close as you can'),
      long('q3', 'What happened', 'What happened, step by step?', 'What you did before it went missing. Never share your password with anyone.'),
    ],
  },
  {
    name: 'Crashes',
    questions: [
      short('q1', 'Doing when it crashed', 'What were you doing when it crashed?', 'For example: opening the map, starting a trial, using an item'),
      short('q2', 'Device and connection', 'Your device and connection', 'For example: iPhone XR on Wi-Fi, PC on cable'),
      long('q3', 'How often', 'Does it happen every time?', 'How often it happens, and the steps that make it crash'),
    ],
  },
  {
    name: 'Other',
    questions: [
      short('q1', 'What broke', 'What feature or item was broken?', 'Its name as it shows in the game'),
      short('q2', 'Where and when', 'Where and when did it happen?', 'The map or room, and the part of the round'),
      long('q3', 'Steps to replicate', 'How can we make it happen again?', 'Steps to replicate it, or what you were doing when it happened'),
    ],
  },
];

function bugCommand() {
  return {
    name: BUG_COMMAND_NAME,
    description: 'Report a bug in the game',
    contexts: [0],
    options: [
      {
        type: 3,
        name: 'type',
        description: 'What kind of bug is it?',
        required: true,
        choices: BUG_FORMS.map((form) => ({ name: form.name, value: form.name })),
      },
    ],
  };
}

function bugPanelCommand() {
  return {
    name: BUG_PANEL_COMMAND_NAME,
    description: 'Post a button in this channel that does the same as /bug',
    defaultMemberPermissions: PermissionFlagsBits.ManageGuild,
    contexts: [0],
  };
}

function bugPanel() {
  return {
    embeds: [
      {
        title: 'Help us improve the game',
        description:
          'Is something not working right? Tell us what went wrong in a short form.\n' +
          'Have a video or a screenshot of the console (/console or F9) ready. You can also type /bug.',
        color: 0x5865f2,
      },
    ],
    components: [{ type: 1, components: [{ type: 2, style: 1, label: 'Report a bug', emoji: { name: '🐛' }, custom_id: 'bug:start' }] }],
  };
}

function bugForm(typeIndex) {
  const form = BUG_FORMS[typeIndex];
  return {
    title: `Bug report: ${form.name}`.slice(0, 45),
    custom_id: `bug:form:${typeIndex}`,
    components: [
      {
        type: 18,
        label: 'Is it a major or minor bug?',
        description: 'Major: softlocks or breaks the game. Minor: fixes itself or does not fully break it.',
        component: {
          type: 3,
          custom_id: 'severity',
          placeholder: 'Pick one',
          min_values: 1,
          max_values: 1,
          required: true,
          options: Object.entries(SEVERITIES).map(([value, s]) => ({ label: s.label, value, description: s.description, emoji: { name: s.emoji } })),
        },
      },
      ...form.questions.map((q) => ({
        type: 18,
        label: q.label,
        description: q.description,
        component: { type: 4, custom_id: q.id, style: q.style, required: true, max_length: q.max },
      })),
      {
        type: 18,
        label: 'Video or developer console screenshot',
        description: 'A video of the bug, or a screenshot of the console (/console or F9)',
        component: { type: 19, custom_id: 'media', min_values: 1, max_values: 5, required: true },
      },
    ],
  };
}

function bugButtons() {
  return {
    type: 1,
    components: [
      { type: 2, style: 2, label: 'Under Review', custom_id: 'bug:status:review' },
      { type: 2, style: 3, label: 'Fixed', custom_id: 'bug:status:fixed' },
      { type: 2, style: 4, label: 'Not a Bug', custom_id: 'bug:status:notabug' },
    ],
  };
}

function bugCard(report) {
  const fields = [
    { name: 'Severity', value: `${report.severity.emoji} ${report.severity.label}` },
    ...report.answers.map((a) => ({ name: a.field, value: a.value.slice(0, 1024) })),
  ];
  if (report.notAttached.length > 0) {
    fields.push({ name: 'Not attached', value: report.notAttached.map((f) => `${escapeMd(f.name)} (${toMb(f.size ?? 0)}): ${f.reason}`).join('\n').slice(0, 1024) });
  }
  fields.push({ name: 'From', value: `<@${report.reporterId}>` }, { name: 'Status', value: BUG_STATUSES.new.label });
  return { title: `Bug Type: ${report.type}`.slice(0, 256), color: BUG_STATUSES.new.color, fields, timestamp: new Date().toISOString() };
}

const tagKey = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, '');
function findTag(forum, name) {
  return (forum.availableTags ?? []).find((tag) => tagKey(tag.name) === tagKey(name))?.id ?? null;
}

function isBugInteraction(interaction) {
  if (interaction.isChatInputCommand?.()) return [BUG_COMMAND_NAME, BUG_PANEL_COMMAND_NAME].includes(interaction.commandName);
  if (interaction.customId === 'bug:start' || interaction.customId === 'bug:type') return true;
  if (interaction.isModalSubmit?.() && String(interaction.customId).startsWith('bug:form:')) return true;
  return Boolean(interaction.isButton?.() && String(interaction.customId).startsWith('bug:status:'));
}

async function handleBugInteraction(interaction) {
  if (interaction.commandName === BUG_PANEL_COMMAND_NAME) return postBugPanel(interaction);
  if (interaction.customId === 'bug:start') return askForBugType(interaction);
  if (interaction.customId === 'bug:type') return openBugForm(interaction, interaction.values[0]);
  if (interaction.isChatInputCommand?.()) return openBugForm(interaction, interaction.options.getString('type') ?? '');
  if (interaction.isModalSubmit?.()) return sendBugReport(interaction);
  return setBugStatus(interaction);
}

async function postBugPanel(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (!interaction.channel) {
    await interaction.editReply("I can't see this channel. Give me View Channel and Send Messages here, then try again.");
    return;
  }
  await interaction.channel.send(bugPanel());
  const target = bugChannelFor(interaction);
  const isHere = [interaction.channelId, interaction.channel.parentId].includes(target);
  await interaction.editReply(
    `✅ The bug button is posted. This keeps working after a restart, so you only need to do it once.${isHere ? '' : `\nThis is not one of the bug channels, so reports from this button count as /bug in <#${target}>.`}`,
  );
}

async function refuseWhileWaiting(interaction) {
  const waitMs = (bugCooldowns.get(interaction.user.id) ?? -Infinity) + config.bugCooldownSeconds * 1000 - Date.now();
  if (waitMs <= 0) return false;
  await interaction.reply({ content: `You can send another bug report in ${Math.ceil(waitMs / 1000)} second(s).`, flags: MessageFlags.Ephemeral });
  return true;
}

async function askForBugType(interaction) {
  if (await refuseWhileWaiting(interaction)) return;
  await interaction.reply({
    content: 'What kind of bug is it?',
    components: [
      {
        type: 1,
        components: [{ type: 3, custom_id: 'bug:type', placeholder: 'Pick the type of bug', options: BUG_FORMS.map((form) => ({ label: form.name, value: form.name })) }],
      },
    ],
    flags: MessageFlags.Ephemeral,
  });
}

async function openBugForm(interaction, type) {
  const index = BUG_FORMS.findIndex((form) => form.name === type);
  if (index === -1) {
    await interaction.reply({ content: 'Pick a bug type from the list.', flags: MessageFlags.Ephemeral });
    return;
  }
  if (await refuseWhileWaiting(interaction)) return;
  await interaction.showModal({ toJSON: () => bugForm(index) });
}

async function sendBugReport(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const form = BUG_FORMS[Number(String(interaction.customId).split(':')[2])] ?? BUG_FORMS.at(-1);
  const type = form.name;
  const text = (id) => {
    try {
      return String(interaction.fields.getTextInputValue(id) ?? '').trim();
    } catch {
      return '';
    }
  };
  const severity = SEVERITIES[interaction.fields.getStringSelectValues('severity')?.[0]] ?? SEVERITIES.minor;
  const uploads = [...(interaction.fields.getUploadedFiles('media')?.values() ?? [])];
  const report = {
    type,
    severity,
    answers: form.questions.map((q) => ({ field: q.field, value: text(q.id) || '-' })),
    reporterId: interaction.user.id,
    notAttached: [],
  };

  const sourceId = bugChannelFor(interaction);
  const toStaff = config.privateBugChannelIds.includes(sourceId);
  const targetId = toStaff ? config.bugStaffChannelId : sourceId;
  const channel = await client.channels.fetch(targetId).catch(() => null);
  const isForum = channel?.type === ChannelType.GuildForum;
  if (!channel || !(isForum || channel.isTextBased?.())) {
    console.error(`${toStaff ? 'BUG_STAFF_CHANNEL_ID' : 'BUG_CHANNEL_ID'} ${targetId} is not a text or forum channel the bot can see.`);
    await interaction.editReply('Bug reports are not set up right now, so your report was not sent. Please tell the staff.');
    return;
  }

  const limit = uploadLimitBytes(channel.guild);
  const files = [];
  for (const file of uploads) {
    if ((file.size ?? 0) > limit) {
      report.notAttached.push({ name: file.name || 'file', size: file.size, reason: `over the ${toMb(limit)} limit` });
      continue;
    }
    try {
      const data = await fetchFile(file.url);
      files.push({ attachment: data, name: file.name || 'file', size: data.length });
    } catch {
      report.notAttached.push({ name: file.name || 'file', size: file.size, reason: 'could not download' });
    }
  }

  const deliver = async (withFiles) => {
    const message = {
      embeds: [bugCard(report)],
      files: withFiles.map((f) => ({ attachment: f.attachment, name: f.name })),
      components: [bugButtons()],
      allowedMentions: { parse: [] },
    };
    if (!isForum) return (await channel.send(message)).url;
    const tags = [...new Set([findTag(channel, severity.label), findTag(channel, type)].filter(Boolean))];
    const post = await channel.threads.create({ name: `${type}: ${report.answers[0].value}`.slice(0, 100), message, appliedTags: tags });
    if (!toStaff) await post.members?.add(interaction.user.id).catch(() => {});
    return `<#${post.id}>`;
  };

  let where;
  let attached = files;
  try {
    where = await deliver(files);
  } catch (err) {
    if (err.code === 40067) {
      console.error(`The forum #${channel.name} needs a tag on every post: add tags named "Major Bug" and "Minor Bug".`);
      await interaction.editReply('The bug report forum is missing its tags, so your report was not sent. Please tell the staff.');
      return;
    }
    if (files.length === 0 || err.code === 50001 || err.code === 50013) throw err;
    console.warn(`Could not upload the files of a bug report (${err.message}), so it was sent without them.`);
    for (const f of files) report.notAttached.push({ name: f.name, size: f.size, reason: 'upload failed' });
    attached = [];
    where = await deliver([]);
  }
  bugCooldowns.set(interaction.user.id, Date.now());

  if (!toStaff) {
    let reply = `✅ Thanks! Your bug report was sent: ${where}`;
    if (report.notAttached.length > 0) {
      reply +=
        `\n⚠️ ${report.notAttached.length} file(s) could not be attached (they are listed on your report). ` +
        'Please add a link to the video in your post, for example from YouTube, Medal or Streamable.';
    }
    await interaction.editReply(reply);
    return;
  }

  const copy = bugCard(report);
  if (attached.length > 0) {
    copy.fields.splice(-2, 0, { name: 'Attached', value: attached.map((f) => escapeMd(f.name)).join('\n').slice(0, 1024) });
  }
  const dmSent = await dmUser(interaction.user.id, {
    content: `📨 Here's a copy of the bug report you sent to ${staffOf(interaction.guild ?? channel.guild)}. I'll message you here when its status changes.`,
    embeds: [copy],
    allowedMentions: { parse: [] },
  });
  let reply = '✅ Thanks! Your bug report was sent to the staff. Only they can see it.\n';
  reply += dmSent
    ? "📨 I sent you a copy in your DMs, and I'll message you there when its status changes."
    : "⚠️ Your DMs are closed, so I couldn't send you a copy or status updates. To get them, allow DMs in this server's Privacy Settings.";
  if (report.notAttached.length > 0) {
    reply +=
      `\n⚠️ ${report.notAttached.length} file(s) could not be attached. ` +
      'Please send the report again with a link to the video in one of the boxes, for example from YouTube, Medal or Streamable.';
  }
  await interaction.editReply(reply);
}

const staffOf = (guild) => (guild?.name ? `the **${escapeMd(guild.name)}** staff` : 'the staff');

async function dmUser(userId, message) {
  try {
    const user = await client.users.fetch(userId);
    await user.send(message);
    return true;
  } catch {
    return false;
  }
}

function isBugStaff(interaction) {
  if (interaction.memberPermissions?.has?.(PermissionFlagsBits.ManageMessages)) return true;
  const roles = interaction.member?.roles;
  const roleIds = roles?.cache ? [...roles.cache.keys()] : Array.isArray(roles) ? roles : [];
  return config.bugStaffRoleIds.some((id) => roleIds.includes(id));
}

async function setBugStatus(interaction) {
  const key = String(interaction.customId).split(':')[2];
  const status = BUG_STATUSES[key];
  if (!isBugStaff(interaction)) {
    await interaction.reply({ content: 'Only staff can change the status of a bug report.', flags: MessageFlags.Ephemeral });
    return;
  }
  if (!status || key === 'new') {
    await interaction.update({ components: [bugButtons()] });
    await interaction.followUp({ content: 'That button was replaced. Pick Under Review, Fixed or Not a Bug.', flags: MessageFlags.Ephemeral });
    return;
  }
  if (interaction.channel?.archived && typeof interaction.channel.setArchived === 'function') {
    await interaction.channel.setArchived(false).catch(() => {});
  }
  const current = interaction.message?.embeds?.[0];
  const card = { ...(current?.toJSON?.() ?? current?.data ?? current ?? {}) };
  const before = String((card.fields ?? []).find((f) => f.name === 'Status')?.value ?? '').split(' · ')[0];
  card.color = status.color;
  card.fields = (card.fields ?? []).map((f) => (f.name === 'Status' ? { ...f, value: `${status.label} · by ${escapeMd(interaction.user.username)}` } : f));
  await interaction.update({ embeds: [card], components: [bugButtons()] });
  await setStatusTag(interaction.channel, status);
  if (status.label !== before && inStaffChannel(interaction)) await tellReporter(interaction, card, status);
}

const inStaffChannel = (interaction) =>
  Boolean(config.bugStaffChannelId) && [interaction.channelId, interaction.channel?.parentId].includes(config.bugStaffChannelId);

async function tellReporter(interaction, card, status) {
  const reporterId = /<@!?(\d{17,20})>/.exec(card.fields.find((f) => f.name === 'From')?.value ?? '')?.[1];
  if (!reporterId) return;
  const copy = { ...card, fields: card.fields.map((f) => (f.name === 'Status' ? { ...f, value: status.label } : f)) };
  const sent = await dmUser(reporterId, {
    content: `📢 Update from ${staffOf(interaction.guild ?? interaction.channel?.guild)}: your bug report is now **${status.label}**.`,
    embeds: [copy],
    allowedMentions: { parse: [] },
  });
  if (!sent) {
    await interaction
      .followUp({
        content: `The status was changed, but I couldn't DM <@${reporterId}> about it (their DMs may be closed).`,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      })
      .catch(() => {});
  }
}

async function setStatusTag(post, status) {
  const forum = post?.parent;
  if (forum?.type !== ChannelType.GuildForum || typeof post.setAppliedTags !== 'function') return;
  const statusTags = Object.values(BUG_STATUSES).map((s) => findTag(forum, s.label)).filter(Boolean);
  const newTag = findTag(forum, status.label);
  const kept = (post.appliedTags ?? []).filter((id) => !statusTags.includes(id));
  const tags = newTag ? [...kept, newTag].slice(0, 5) : kept;
  if (tags.join() !== (post.appliedTags ?? []).join()) {
    await post.setAppliedTags(tags).catch((err) => console.warn(`Could not change the tags of the post "${post.name}": ${err.message}`));
  }
}

function bugChannelFor(interaction) {
  const here = [interaction.channelId, interaction.channel?.id, interaction.channel?.parentId];
  return here.find((id) => id && config.bugChannelIds.includes(id)) ?? config.bugChannelIds[0];
}

async function checkBugReports(readyClient) {
  for (const id of config.privateBugChannelIds) {
    if (!config.bugChannelIds.includes(id)) console.warn(`Warning: PRIVATE_BUG_CHANNEL_IDS has ${id}, but it is not in BUG_CHANNEL_ID, so it does nothing.`);
  }
  if (config.bugStaffChannelId && config.privateBugChannelIds.length === 0) {
    console.warn('Warning: BUG_STAFF_CHANNEL_ID is set, but PRIVATE_BUG_CHANNEL_IDS is empty, so no reports go to the staff channel.');
  }
  const staff = config.privateBugChannelIds.length > 0 ? await checkStaffChannel(readyClient) : null;
  const names = [];
  for (const id of config.bugChannelIds) names.push(await checkBugChannel(readyClient, id, staff));
  if (config.bugChannelIds.length > 1 && names[0]) {
    console.log(
      config.privateBugChannelIds.includes(config.bugChannelIds[0])
        ? `/bug used outside the bug channels counts as /bug in ${names[0]}.`
        : `Each report goes to the bug channel /bug was used in; from any other channel it goes to ${names[0]}.`,
    );
  }
}

async function checkBugChannel(readyClient, id, staff) {
  const channel = await readyClient.channels.fetch(id).catch(() => null);
  const isForum = channel?.type === ChannelType.GuildForum;
  if (!channel || !(isForum || channel.isTextBased?.())) {
    console.warn(`Warning: BUG_CHANNEL_ID ${id} is not a text or forum channel the bot can see.`);
    return null;
  }
  if (config.privateBugChannelIds.includes(id)) {
    if (staff) {
      console.log(
        `Bug reports: on. /bug in #${channel.name} sends each report to the staff-only #${staff.name}, ` +
          `and the reporter gets a copy by DM (upload limit ${toMb(uploadLimitBytes(staff.guild))}).`,
      );
    }
    return `#${channel.name}`;
  }
  warnBugPermissions(readyClient, channel, isForum);
  if (isForum) tipForumTags(channel);
  console.log(`Bug reports: on. /bug posts to ${isForum ? 'the forum ' : ''}#${channel.name} (upload limit ${toMb(uploadLimitBytes(channel.guild))}).`);
  return `#${channel.name}`;
}

async function checkStaffChannel(readyClient) {
  const id = config.bugStaffChannelId;
  const channel = await readyClient.channels.fetch(id).catch(() => null);
  const isForum = channel?.type === ChannelType.GuildForum;
  if (!channel || !(isForum || channel.isTextBased?.())) {
    console.warn(`Warning: BUG_STAFF_CHANNEL_ID ${id} is not a text or forum channel the bot can see, so reports from PRIVATE_BUG_CHANNEL_IDS can't be sent.`);
    return null;
  }
  warnBugPermissions(readyClient, channel, isForum);
  const everyone = channel.guild?.roles?.everyone;
  if (everyone && channel.permissionsFor?.(everyone)?.has?.(PermissionFlagsBits.ViewChannel)) {
    console.warn(`Warning: everyone can see #${channel.name}. Hide it from @everyone so only the staff can see the bug reports there.`);
  }
  if (isForum) tipForumTags(channel);
  return channel;
}

function warnBugPermissions(readyClient, channel, isForum) {
  const F = PermissionFlagsBits;
  const needed = [F.ViewChannel, F.SendMessages, F.AttachFiles, F.EmbedLinks, F.ReadMessageHistory];
  if (isForum) needed.push(F.SendMessagesInThreads);
  const perms = channel.permissionsFor?.(readyClient.user);
  if (perms && !perms.has(needed)) {
    console.warn(
      `Warning: in #${channel.name} the bot needs View Channel, ${isForum ? 'Create Posts, Send Messages in Posts' : 'Send Messages'}, ` +
        'Attach Files, Embed Links and Read Message History.',
    );
  }
}

function tipForumTags(channel) {
  const missing = ['Major Bug', 'Minor Bug'].filter((name) => !findTag(channel, name));
  if (missing.length > 0) console.log(`Tip: add forum tags named ${missing.join(' and ')} to #${channel.name}, and the bot will tag each report.`);
}

const COMMAND_ONLY_NOTICE_MS = 8 * 1000;
const COMMAND_ONLY_NOTICE_GAP_MS = 60 * 1000;
const commandOnlyNoticeAt = new Map();

async function enforceCommandOnly(message) {
  if (!message.guildId || !config.commandOnlyChannelIds.includes(message.channelId)) return;
  if (message.author?.bot || message.webhookId || message.system) return;
  const member = message.member ?? (await message.guild?.members?.fetch?.(message.author.id).catch(() => null));
  if (member && message.channel?.permissionsFor?.(member)?.has(PermissionFlagsBits.ManageMessages)) return;
  try {
    await message.delete();
  } catch (err) {
    if (err.code === 10008) return;
    console.warn(`Could not remove a message in #${message.channel?.name ?? message.channelId}: ${err.message}. Give the bot Manage Messages in that channel.`);
    return;
  }
  const last = commandOnlyNoticeAt.get(message.author.id) ?? 0;
  if (Date.now() - last < COMMAND_ONLY_NOTICE_GAP_MS) return;
  if (commandOnlyNoticeAt.size > 5000) commandOnlyNoticeAt.clear();
  commandOnlyNoticeAt.set(message.author.id, Date.now());
  const notice = await message.channel
    ?.send({
      content: `<@${message.author.id}>, only commands such as /bug can be used here, so your message was removed.`,
      allowedMentions: { users: [message.author.id] },
    })
    .catch(() => null);
  if (notice) setTimeout(() => notice.delete().catch(() => {}), COMMAND_ONLY_NOTICE_MS).unref?.();
}

async function checkCommandOnlyChannels(readyClient) {
  const names = [];
  for (const id of config.commandOnlyChannelIds) {
    const channel = await readyClient.channels.fetch(id).catch(() => null);
    if (!channel) {
      console.warn(`Warning: COMMAND_ONLY_CHANNEL_IDS has ${id}, but the bot can't see that channel.`);
      continue;
    }
    names.push(`#${channel.name}`);
    const perms = channel.permissionsFor?.(readyClient.user);
    if (perms && !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageMessages])) {
      console.warn(`Warning: the bot needs View Channel and Manage Messages in #${channel.name} to remove messages there.`);
    }
  }
  if (names.length > 0) console.log(`Command-only channels: ${names.join(', ')}. Ordinary messages there are removed.`);
}

function hasAnyRole(interaction, wanted) {
  const roles = interaction.member?.roles;
  const roleIds = roles?.cache ? [...roles.cache.keys()] : Array.isArray(roles) ? roles : [];
  return wanted.some((id) => roleIds.includes(id));
}

const VIDEO_PING_COMMAND_NAME = 'video-ping';
const videoPingAt = new Map();

const videoPingGuild = (readyClient) => readyClient.guilds.cache.find((guild) => guild.roles.cache.has(config.videoPingRoleId)) ?? null;

function videoPingCommand() {
  return {
    name: VIDEO_PING_COMMAND_NAME,
    description: 'Ping the video role in this channel (content creators only)',
    contexts: [0],
    options: [{ type: 3, name: 'message', description: 'What to say with the ping, for example your video link', required: false, maxLength: 1500 }],
  };
}

function videoPingRefusal(interaction) {
  const F = PermissionFlagsBits;
  if (!hasAnyRole(interaction, config.creatorRoleIds)) return 'Only content creators can use /video-ping.';
  const channel = interaction.channel;
  if (!channel || typeof channel.send !== 'function') return "I can't post in this channel.";
  const send = channel.isThread?.() ? F.SendMessagesInThreads : F.SendMessages;

  const here = [channel.id, channel.parentId];
  if (config.videoPingChannelIds.length > 0) {
    if (!config.videoPingChannelIds.some((id) => here.includes(id))) {
      return `Use /video-ping in ${config.videoPingChannelIds.map((id) => `<#${id}>`).join(' or ')}.`;
    }
  } else if (config.commandOnlyChannelIds.includes(channel.id) || !interaction.memberPermissions?.has(send)) {
    return "You can't send messages in this channel, so you can't ping from here either.";
  }

  const mine = interaction.appPermissions;
  if (mine && !mine.has([F.ViewChannel, send])) return "I can't post in this channel. Please ask an admin to give me View Channel and Send Messages here.";
  const role = interaction.guild?.roles.cache.get(config.videoPingRoleId);
  if (mine && !role?.mentionable && !mine.has(F.MentionEveryone)) {
    return 'I\'m not allowed to ping roles here. Please ask an admin to give me the "Mention @everyone, @here, and All Roles" permission.';
  }
  const waitMs = (videoPingAt.get(interaction.user.id) ?? -Infinity) + config.videoPingCooldownSeconds * 1000 - Date.now();
  if (waitMs > 0) return `You can ping again in ${Math.ceil(waitMs / 1000)} second(s).`;
  return null;
}

async function runVideoPing(interaction) {
  const refusal = videoPingRefusal(interaction);
  if (refusal) {
    await interaction.reply({ content: refusal, flags: MessageFlags.Ephemeral });
    return;
  }
  const previous = videoPingAt.get(interaction.user.id);
  videoPingAt.set(interaction.user.id, Date.now());
  try {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const text = interaction.options.getString('message')?.trim();
    const sent = await interaction.channel.send({
      content: `<@&${config.videoPingRoleId}>${text ? ` ${text}` : ''}\n-# Video ping by <@${interaction.user.id}>`,
      // Only the video role can ever be pinged, whatever the creator types in the message.
      allowedMentions: { parse: [], roles: [config.videoPingRoleId] },
    });
    await interaction.editReply(`✅ Pinged <@&${config.videoPingRoleId}>: ${sent.url}`);
  } catch (err) {
    if (previous === undefined) videoPingAt.delete(interaction.user.id);
    else videoPingAt.set(interaction.user.id, previous);
    throw err;
  }
}

function checkVideoPing(readyClient) {
  const F = PermissionFlagsBits;
  const guild = videoPingGuild(readyClient);
  if (!guild) {
    console.warn(`Warning: the bot can't find a role with the ID in VIDEO_PING_ROLE_ID (${config.videoPingRoleId}) in any of its servers, so /video-ping is off.`);
    return;
  }
  const role = guild.roles.cache.get(config.videoPingRoleId);
  if (role.mentionable) {
    console.warn(`Warning: "Allow anyone to @mention this role" is on for @${role.name}, so everyone can ping it. Turn it off to keep it to /video-ping.`);
  }
  const names = [];
  for (const id of config.creatorRoleIds) {
    const creator = guild.roles.cache.get(id);
    if (!creator) {
      console.warn(`Warning: CREATOR_ROLE_IDS has ${id}, but ${guild.name} has no role with that ID.`);
      continue;
    }
    names.push(`@${creator.name}`);
    if (creator.permissions.has(F.MentionEveryone)) {
      console.warn(`Warning: @${creator.name} has the "Mention @everyone, @here, and All Roles" permission, so it can ping every role. Turn it off for that role.`);
    }
    const open = guild.channels.cache.filter((c) => c.permissionOverwrites?.cache.get(id)?.allow.has(F.MentionEveryone));
    if (open.size > 0) {
      console.warn(`Warning: @${creator.name} is allowed to ping every role in ${open.map((c) => `#${c.name}`).join(', ')}. Remove that from the channel permissions.`);
    }
  }
  if (guild.roles.everyone?.permissions.has(F.MentionEveryone)) {
    console.warn(`Warning: @everyone in ${guild.name} may ping every role. Turn off "Mention @everyone, @here, and All Roles" for @everyone.`);
  }
  if (!role.mentionable && guild.members.me && !guild.members.me.permissions.has(F.MentionEveryone)) {
    console.warn(`Warning: the bot needs "Mention @everyone, @here, and All Roles" in ${guild.name}, or /video-ping can't ping @${role.name}.`);
  }
  if (names.length > 0) console.log(`Video pings: on. ${names.join(', ')} can ping @${role.name} with /video-ping.`);
}

const APPEAL_PANEL_COMMAND_NAME = 'appeal-panel';
const APPEAL_PING_PANEL_COMMAND_NAME = 'appeal-ping-panel';
const TRANSCRIPT_COMMAND_NAME = 'transcript';
// "code" is the start of the ticket channel's name, for example gs-banned-001. Ticket names may only use lowercase letters, numbers and dashes.
const APPEAL_TYPES = {
  gameban: { label: 'In-Game Ban', code: 'gs-banned', emoji: '🔨', color: 0xed4245, notice: 'ban', where: 'in-game' },
  gamewarn: { label: 'In-Game Warning', code: 'gs-warned', emoji: '⚠️', color: 0xfee75c, notice: 'warning', where: 'in-game' },
  discordban: { label: 'Discord Ban', code: 'dc-banned', emoji: '🔨', color: 0xed4245, notice: 'ban', where: 'Discord' },
  discordwarn: { label: 'Discord Warning', code: 'dc-warned', emoji: '⚠️', color: 0xfee75c, notice: 'warning', where: 'Discord' },
};

const TICKET_MEMBER_PERMISSIONS = ['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'AttachFiles', 'EmbedLinks'];
// Staff stay anonymous: they answer with Reply in the "Staff only" menu. Typing, reacting or opening a thread would show their name.
const TICKET_STAFF_PERMISSIONS = ['ViewChannel', 'ReadMessageHistory'];
const TICKET_STAFF_BLOCKED = ['SendMessages', 'AddReactions', 'CreatePublicThreads', 'CreatePrivateThreads', 'SendMessagesInThreads'];

const appealsGuild = (readyClient) =>
  Object.values(config.appealCategoryIds)
    .map((id) => readyClient.channels.cache.get(id)?.guild)
    .find(Boolean) ?? null;

function appealPanelCommand() {
  return {
    name: APPEAL_PANEL_COMMAND_NAME,
    description: 'Post the message with the appeal buttons in this channel',
    defaultMemberPermissions: PermissionFlagsBits.ManageGuild,
    contexts: [0],
  };
}

function transcriptCommand() {
  return {
    name: TRANSCRIPT_COMMAND_NAME,
    description: 'Copy this appeal ticket, with its files and links, to a post in the transcript forum',
    defaultMemberPermissions: PermissionFlagsBits.ManageMessages,
    contexts: [0],
    options: [
      { type: 3, name: 'post', description: 'The forum post to put the transcript in (for example In-Game Ban)', required: true, autocomplete: true },
      { type: 3, name: 'note', description: 'Your summary or decision, shown at the top of the transcript', required: false, maxLength: 1000 },
      {
        type: 7,
        name: 'ticket',
        description: 'The ticket to copy. Only needed when you run this outside the ticket',
        required: false,
        channelTypes: [ChannelType.GuildText],
      },
    ],
  };
}

function appealPingPanelCommand() {
  return {
    name: APPEAL_PING_PANEL_COMMAND_NAME,
    description: 'Post the button that lets moderators turn pings for new appeals on or off',
    defaultMemberPermissions: PermissionFlagsBits.ManageGuild,
    contexts: [0],
  };
}

function appealPingPanel() {
  return {
    embeds: [
      {
        title: 'Pings for new appeals',
        description: 'Staff only. Press the button to get pinged when someone opens an appeal ticket. Press it again to turn the pings off.',
        color: 0x5865f2,
      },
    ],
    components: [{ type: 1, components: [{ type: 2, style: 1, label: 'Appeal pings on/off', emoji: { name: '🔔' }, custom_id: 'appeal:pings:toggle' }] }],
  };
}

function appealPanel() {
  return {
    embeds: [
      {
        title: 'Appeal a ban or warning',
        description:
          'Press the button for what you want to appeal and fill in the short form. ' +
          'A private ticket then opens that only you and the staff can see.',
        color: 0x5865f2,
      },
    ],
    components: [
      {
        type: 1,
        components: Object.entries(APPEAL_TYPES).map(([key, t]) => ({
          type: 2,
          style: 2,
          label: t.label,
          emoji: { name: t.emoji },
          custom_id: `appeal:open:${key}`,
        })),
      },
    ],
  };
}

function appealForm(key) {
  const t = APPEAL_TYPES[key];
  const input = (id, style, max) => ({ type: 4, custom_id: id, style, required: true, max_length: max });
  return {
    title: `${t.label} Appeal`,
    custom_id: `appeal:form:${key}`,
    components: [
      {
        type: 18,
        label: `Your ${t.where} username`,
        description: `The exact name of the account that got the ${t.notice}`,
        component: input('username', 1, 100),
      },
      {
        type: 18,
        label: `Your ${t.notice} notice`,
        description: `What the ${t.notice} message says: the reason, the date, and how long it lasts`,
        component: input('notice', 2, 1000),
      },
      {
        type: 18,
        label: `Why should your ${t.notice} be removed?`,
        description: 'Explain what happened in your own words',
        component: input('reason', 2, 2000),
      },
      {
        type: 18,
        label: `Screenshot of the ${t.notice} notice`,
        description: 'Optional, but it helps the staff check your appeal faster',
        component: { type: 19, custom_id: 'media', min_values: 0, max_values: 3, required: false },
      },
    ],
  };
}

function appealCard(key, appeal) {
  const t = APPEAL_TYPES[key];
  const fields = [{ name: 'Opened by', value: `<@${appeal.user.id}> (${escapeMd(appeal.user.username)})` }];
  if (appeal.notAttached.length > 0) {
    fields.push({ name: 'Not attached', value: appeal.notAttached.map((f) => `${escapeMd(f.name)}: ${f.reason}`).join('\n').slice(0, 1024) });
  }
  return {
    title: `${t.label} Appeal`,
    description: [
      `**${t.where === 'Discord' ? 'Discord' : 'In-game'} username**\n${escapeMd(appeal.username)}`,
      `**${t.notice === 'ban' ? 'Ban' : 'Warning'} notice**\n${appeal.notice}`,
      `**Why the ${t.notice} should be removed**\n${appeal.reason}`,
    ].join('\n\n'),
    color: t.color,
    fields,
    timestamp: new Date().toISOString(),
  };
}

const appealButton = (action, label, style, userId) => ({ type: 2, style, label, custom_id: `appeal:${action}:${userId}` });
// Everyone in a ticket sees the same buttons, so what only staff can do is in the private menu behind "Staff only".
const openTicketButtons = (userId) => ({
  type: 1,
  components: [appealButton('askclose', 'Close ticket', 4, userId), { ...appealButton('menu', 'Staff only', 2, userId), emoji: { name: '🔒' } }],
});
const transcriptButton = (userId) => (config.appealTranscriptChannelId ? [appealButton('transcript', 'Save transcript', 2, userId)] : []);
const staffMenuButtons = (userId) => ({
  type: 1,
  components: [appealButton('reply', 'Reply', 1, userId), ...transcriptButton(userId), appealButton('close', 'Close ticket', 4, userId)],
});
const closedTicketButtons = (userId) => ({
  type: 1,
  components: [...transcriptButton(userId), appealButton('reopen', 'Reopen', 2, userId), appealButton('delete', 'Delete ticket', 4, userId)],
});

function isAppealInteraction(interaction) {
  if (interaction.isChatInputCommand?.()) return [APPEAL_PANEL_COMMAND_NAME, APPEAL_PING_PANEL_COMMAND_NAME, TRANSCRIPT_COMMAND_NAME].includes(interaction.commandName);
  return Boolean((interaction.isButton?.() || interaction.isStringSelectMenu?.() || interaction.isModalSubmit?.()) && String(interaction.customId).startsWith('appeal:'));
}

const isAppealStaff = (interaction) =>
  hasAnyRole(interaction, config.appealStaffRoleIds) || Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels));

async function handleAppealInteraction(interaction) {
  if (interaction.isChatInputCommand?.()) return interaction.commandName === TRANSCRIPT_COMMAND_NAME ? runTranscriptCommand(interaction) : postAppealPanel(interaction);
  const [, action, value] = String(interaction.customId).split(':');
  if (action === 'form') return createAppealTicket(interaction, value);
  if (action === 'open') return openAppealForm(interaction, value);
  if (action === 'pings') return toggleAppealPings(interaction);
  // The person who opened the ticket may close it. Everything else is for staff.
  const mayClose = ['askclose', 'close'].includes(action) && interaction.user.id === value;
  if (!mayClose && !isAppealStaff(interaction)) {
    await interaction.reply({ content: 'This button is only for the staff. You can write your message in this ticket as usual.', flags: MessageFlags.Ephemeral });
    return undefined;
  }
  if (action === 'menu') return openStaffMenu(interaction, value);
  if (action === 'reply') return openStaffReplyForm(interaction, value);
  if (action === 'send') return sendStaffReply(interaction, value);
  if (action === 'askclose') return askToCloseTicket(interaction, value);
  if (action === 'close') return closeAppealTicket(interaction, value);
  if (action === 'reopen') return reopenAppealTicket(interaction, value);
  if (action === 'transcript') return askForTranscriptPost(interaction);
  if (action === 'post') return saveToPickedPost(interaction);
  if (action === 'delete') return deleteAppealTicket(interaction, value);
  if (action === 'forcedelete') return deleteAppealTicket(interaction, value, { withoutTranscript: true });
  return undefined;
}

function appealErrorText(interaction, err) {
  if (interaction.commandName === TRANSCRIPT_COMMAND_NAME || /^appeal:(transcript|post):/.test(interaction.customId)) return `The transcript was not saved: ${err.message}`;
  if (interaction.isChatInputCommand?.()) return `The panel was not posted: ${err.code === 50001 || err.code === 50013 ? "I can't post in this channel." : err.message}`;
  if (String(interaction.customId).startsWith('appeal:send:')) {
    return `Your reply was not sent: ${err.code === 50001 || err.code === 50013 ? "I can't post in this channel." : err.message}`;
  }
  if (interaction.isModalSubmit?.() || String(interaction.customId).startsWith('appeal:open:')) {
    return "Something went wrong, so your appeal was not sent. Please tell the staff, and try again later.";
  }
  if (err.code === 50001 || err.code === 50013) return "I'm missing permissions for that. I need Manage Channels and Manage Roles in this server.";
  return `That didn't work: ${err.message}`;
}

async function postAppealPanel(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (!interaction.channel) {
    await interaction.editReply("I can't see this channel. Give me View Channel and Send Messages here, then try again.");
    return;
  }
  const forPings = interaction.commandName === APPEAL_PING_PANEL_COMMAND_NAME;
  await interaction.channel.send(forPings ? appealPingPanel() : appealPanel());
  await interaction.editReply(`✅ The ${forPings ? 'ping button is' : 'appeal buttons are'} posted. This keeps working after a restart, so you only need to do it once.`);
}

async function toggleAppealPings(interaction) {
  const roleId = config.appealPingRoleId;
  if (!roleId) {
    await interaction.reply({ content: 'Appeal pings are not set up right now.', flags: MessageFlags.Ephemeral });
    return;
  }
  const isOn = hasAnyRole(interaction, [roleId]);
  // Anyone who left the staff can still turn their pings off.
  if (!isOn && !hasAnyRole(interaction, config.appealStaffRoleIds) && !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    await interaction.reply({ content: 'Only staff can turn on appeal pings.', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    if (isOn) await interaction.member.roles.remove(roleId, 'Turned appeal pings off');
    else await interaction.member.roles.add(roleId, 'Turned appeal pings on');
  } catch (err) {
    console.error(`Could not change the appeal ping role of ${interaction.user.username}: ${err.message}`);
    await interaction.editReply(
      err.code === 50013
        ? `I can't change <@&${roleId}>. Please ask an admin to give me Manage Roles, and to move my role above it in Server Settings → Roles.`
        : `That didn't work: ${err.message}`,
    );
    return;
  }
  await interaction.editReply(
    isOn ? "🔕 Appeal pings are off. You won't be pinged for new appeals." : "🔔 Appeal pings are on. You'll be pinged when a new appeal ticket opens. Press the button again to turn them off.",
  );
}

const appealTopic = (key, userId) => `${APPEAL_TYPES[key].label} Appeal · opened by <@${userId}>`;

function findOpenAppeal(guild, key, userId) {
  return guild?.channels.cache.find(
    (channel) => channel.topic === appealTopic(key, userId) && channel.permissionOverwrites?.cache.get(userId)?.allow.has(PermissionFlagsBits.ViewChannel),
  );
}

const alreadyOpenText = (key, channel) => `You already have an open ${APPEAL_TYPES[key].label} appeal: <#${channel.id}>. Please add anything new there.`;

async function openAppealForm(interaction, key) {
  if (!APPEAL_TYPES[key]) {
    await interaction.reply({ content: 'That button is out of date. Please ask the staff to post the appeal buttons again.', flags: MessageFlags.Ephemeral });
    return;
  }
  const existing = findOpenAppeal(interaction.guild, key, interaction.user.id);
  if (existing) {
    await interaction.reply({ content: alreadyOpenText(key, existing), flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.showModal({ toJSON: () => appealForm(key) });
}

function nextAppealNumber(guild, key) {
  const pattern = new RegExp(`^${APPEAL_TYPES[key].code}-(\\d+)$`);
  let highest = state.appealCounts[key] ?? 0;
  for (const channel of guild.channels.cache.values()) {
    const found = pattern.exec(channel.name ?? '');
    if (found) highest = Math.max(highest, Number(found[1]));
  }
  return highest + 1;
}

async function downloadUploads(uploads, limit) {
  const files = [];
  const notAttached = [];
  for (const file of uploads) {
    const name = file.name || 'file';
    if ((file.size ?? 0) > limit) {
      notAttached.push({ name, reason: `over the ${toMb(limit)} limit` });
      continue;
    }
    try {
      files.push({ attachment: await fetchFile(file.url), name });
    } catch {
      notAttached.push({ name, reason: 'could not download' });
    }
  }
  return { files, notAttached };
}

async function createAppealTicket(interaction, key) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const type = APPEAL_TYPES[key];
  const { user, guild } = interaction;
  const category = await client.channels.fetch(config.appealCategoryIds[key]).catch(() => null);
  if (category?.type !== ChannelType.GuildCategory || category.guild.id !== guild?.id) {
    throw new Error(`the category for ${type.label} appeals (${config.appealCategoryIds[key]}) is not a category the bot can see in this server`);
  }

  const text = (id) => interaction.fields.getTextInputValue(id).trim() || '-';
  const uploads = [...(interaction.fields.getUploadedFiles('media')?.values() ?? [])];
  const { files, notAttached } = await downloadUploads(uploads, uploadLimitBytes(guild));
  const appeal = { user, username: text('username'), notice: text('notice'), reason: text('reason'), notAttached };

  // One at a time, so two people never get the same ticket number.
  const { channel, existing } = await withLock('appeals', async () => {
    const open = findOpenAppeal(guild, key, user.id);
    if (open) return { existing: open };
    const number = nextAppealNumber(guild, key);
    const allow = TICKET_MEMBER_PERMISSIONS;
    // Discord only lets a bot block permissions that it has itself.
    const staffDeny = TICKET_STAFF_BLOCKED.filter((name) => guild.members.me?.permissions.has(name) ?? true);
    const created = await guild.channels
      .create({
        name: `${type.code}-${String(number).padStart(3, '0')}`,
        type: ChannelType.GuildText,
        parent: category.id,
        topic: appealTopic(key, user.id),
        permissionOverwrites: [
          { id: guild.id, type: OverwriteType.Role, deny: [PermissionFlagsBits.ViewChannel] },
          { id: client.user.id, type: OverwriteType.Member, allow },
          { id: user.id, type: OverwriteType.Member, allow },
          ...config.appealStaffRoleIds.filter((id) => guild.roles.cache.has(id)).map((id) => ({ id, type: OverwriteType.Role, allow: TICKET_STAFF_PERMISSIONS, deny: staffDeny })),
        ],
      })
      .catch((err) => {
        if (/MAX_CHANNELS/.test(err.message)) console.error(`The category "${category.name}" is full (Discord allows 50 channels in one). Delete closed tickets there.`);
        throw err;
      });
    state.appealCounts[key] = number;
    saveState();
    return { channel: created };
  });
  if (existing) {
    await interaction.editReply(alreadyOpenText(key, existing));
    return;
  }

  const pingRoleId = guild.roles.cache.has(config.appealPingRoleId) ? config.appealPingRoleId : null;
  const send = (withFiles) =>
    channel.send({
      content:
        `<@${user.id}>, thanks for your appeal. The staff will answer you here. If you have more proof, you can post it in this ticket.` +
        (pingRoleId ? `\n-# New ${type.label} appeal for <@&${pingRoleId}>` : ''),
      embeds: [appealCard(key, appeal)],
      files: withFiles,
      components: [openTicketButtons(user.id)],
      allowedMentions: { users: [user.id], roles: pingRoleId ? [pingRoleId] : [] },
    });
  try {
    await send(files).catch((err) => {
      if (files.length === 0) throw err;
      console.warn(`Could not upload the screenshots of #${channel.name} (${err.message}), so the appeal was posted without them.`);
      for (const f of files) appeal.notAttached.push({ name: f.name, reason: 'upload failed' });
      return send([]);
    });
  } catch (err) {
    await channel.delete().catch(() => {});
    throw err;
  }

  let reply = `✅ Your appeal ticket is open: <#${channel.id}>`;
  if (appeal.notAttached.length > 0) reply += `\n⚠️ ${appeal.notAttached.length} screenshot(s) could not be attached. Please post them in the ticket.`;
  await interaction.editReply(reply);
}

const isAppealOpen = (channel, userId) => Boolean(channel?.permissionOverwrites?.cache.get(userId)?.allow.has(PermissionFlagsBits.ViewChannel));

// Tickets never show which moderator did something, so it is written down where only the staff can see it.
async function logStaffAction(interaction, ticketName, action, text = null) {
  const who = interaction.user;
  if (config.appealLogChannelId) {
    try {
      const log = await client.channels.fetch(config.appealLogChannelId);
      await log.send({
        content: `**${ticketName}** · <@${who.id}> (${escapeMd(who.username)}) ${action}`,
        embeds: text ? [{ description: text, color: 0x5865f2 }] : [],
        allowedMentions: { parse: [] },
      });
      return;
    } catch (err) {
      console.warn(`Could not post in APPEAL_LOG_CHANNEL_ID (${config.appealLogChannelId}): ${err.message}`);
    }
  }
  console.log(`${ticketName}: ${who.username} (${who.id}) ${action}.`);
}

async function openStaffMenu(interaction, userId) {
  const isOpen = isAppealOpen(interaction.channel, userId);
  await interaction.reply({
    content: isOpen
      ? `**${interaction.channel.name}** · Only you can see this menu. **Reply** posts your message through the bot, without your name.`
      : 'This ticket is closed. To open it again, press Reopen under the closing message.',
    components: isOpen ? [staffMenuButtons(userId)] : [],
    flags: MessageFlags.Ephemeral,
  });
}

async function openStaffReplyForm(interaction, userId) {
  if (!isAppealOpen(interaction.channel, userId)) {
    await interaction.reply({ content: 'This ticket is closed, so the person would not see your reply. Reopen it first.', flags: MessageFlags.Ephemeral });
    return;
  }
  const form = {
    title: 'Reply as staff',
    custom_id: `appeal:send:${userId}`,
    components: [
      {
        type: 18,
        label: 'Your message',
        description: 'The bot posts this in the ticket. Your name is not shown.',
        component: { type: 4, custom_id: 'text', style: 2, required: true, max_length: 1900 },
      },
      {
        type: 18,
        label: 'Files',
        description: 'Optional. Check that your name is not in the picture or the file name.',
        component: { type: 19, custom_id: 'media', min_values: 0, max_values: 5, required: false },
      },
    ],
  };
  await interaction.showModal({ toJSON: () => form });
}

const STAFF_REPLY_HEADING = '**Staff**';

// Only the newest staff message keeps the button, so it stays close to the end of the ticket.
async function removeOldStaffButtons(channel, newestId) {
  const recent = await channel.messages.fetch({ limit: 50 }).catch(() => null);
  for (const message of recent?.values() ?? []) {
    if (message.id === newestId || message.author.id !== client.user.id || message.components.length === 0) continue;
    if (message.content.startsWith(STAFF_REPLY_HEADING)) await message.edit({ components: [] }).catch(() => {});
  }
}

async function sendStaffReply(interaction, userId) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const { channel } = interaction;
  if (!isAppealOpen(channel, userId)) {
    await interaction.editReply('This ticket was closed in the meantime, so your reply was not sent. Reopen it first.');
    return;
  }
  const text = interaction.fields.getTextInputValue('text').trim();
  const uploads = [...(interaction.fields.getUploadedFiles('media')?.values() ?? [])];
  const { files, notAttached } = await downloadUploads(uploads, uploadLimitBytes(interaction.guild));
  if (!text && files.length === 0) {
    await interaction.editReply('Your message was empty, so nothing was sent.');
    return;
  }
  const sent = await channel.send({
    content: `${STAFF_REPLY_HEADING}\n${text}`,
    files,
    components: [openTicketButtons(userId)],
    allowedMentions: { parse: [] },
  });
  await removeOldStaffButtons(channel, sent.id);
  await logStaffAction(interaction, channel.name, `replied${files.length > 0 ? ` with ${files.length} file(s)` : ''}`, text);
  if (notAttached.length > 0) {
    await interaction.editReply(`Your message was sent, but these files could not be attached:\n${notAttached.map((f) => `${escapeMd(f.name)}: ${f.reason}`).join('\n')}`.slice(0, 2000));
    return;
  }
  await interaction.deleteReply().catch(() => {});
}

async function askToCloseTicket(interaction, userId) {
  if (!isAppealOpen(interaction.channel, userId)) {
    await interaction.reply({ content: 'This ticket is already closed.', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.reply({
    content:
      interaction.user.id === userId
        ? "Do you want to close this ticket? You won't be able to see it anymore, and only the staff can open it again."
        : `Do you want to close this ticket? <@${userId}> won't be able to see it anymore.`,
    components: [{ type: 1, components: [appealButton('close', 'Yes, close it', 4, userId)] }],
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}

async function closeAppealTicket(interaction, userId) {
  const { channel } = interaction;
  if (!isAppealOpen(channel, userId)) {
    await interaction.reply({ content: 'This ticket is already closed.', flags: MessageFlags.Ephemeral });
    return;
  }
  const byOpener = interaction.user.id === userId;
  await interaction.deferUpdate();
  await channel.permissionOverwrites.delete(userId, `Ticket closed by ${interaction.user.username}`);
  await interaction.editReply({ content: 'You closed this ticket.', components: [] });
  await logStaffAction(interaction, channel.name, byOpener ? 'closed their own ticket' : 'closed the ticket');

  const saves = config.appealTranscriptChannelId !== '';
  const closed = byOpener ? `🔒 <@${userId}> closed this ticket.` : `🔒 The staff closed this ticket. <@${userId}> can no longer see it.`;
  const notice = await channel.send({
    content: `${closed}${saves ? `\n-# 📄 Save the transcript before you delete this ticket: press Save transcript, or use /${TRANSCRIPT_COMMAND_NAME}.` : ''}`,
    components: [closedTicketButtons(userId)],
    allowedMentions: { parse: [] },
  });
  if (!saves || !state.appealTranscripts[channel.id]) return;
  // It was saved before, so the rest of the ticket goes to the same post.
  try {
    const result = await saveAppealTranscript(channel);
    if (result) await notice.edit({ content: `${closed}\n📄 Transcript: ${result.header.url}`, allowedMentions: { parse: [] } });
  } catch (err) {
    console.error(`Could not update the transcript of #${channel.name}:`, err);
  }
}

// A ticket's topic says what kind of appeal it is and who opened it.
function readAppealTopic(channel) {
  const userId = /<@(\d{17,20})>$/.exec(channel?.topic ?? '')?.[1];
  const key = Object.keys(APPEAL_TYPES).find((k) => channel?.topic === appealTopic(k, userId));
  return key ? { key, userId } : null;
}

const isAppealCard = (message) => message.author.id === client.user.id && Boolean(message.embeds[0]?.title?.endsWith(' Appeal'));

async function messagesAfter(channel, lastId) {
  const found = [];
  let after = lastId;
  for (;;) {
    const page = await channel.messages.fetch({ limit: 100, after, cache: false });
    const sorted = [...page.values()].sort((a, b) => (isNewer(a.id, b.id) ? 1 : -1));
    found.push(...sorted);
    if (page.size < 100) return found;
    after = sorted.at(-1).id;
  }
}

function transcriptEntry(message) {
  const mine = message.author.id === client.user.id;
  const time = discordTime(message.createdTimestamp);
  const forwarded = [...(message.messageSnapshots?.values() ?? [])];
  const files = [message, ...forwarded].flatMap((m) => [...(m.attachments?.values() ?? [])]);
  if (isAppealCard(message)) return { text: files.length > 0 ? '**Screenshots from the form**' : '', files, counts: false };

  let text = message.content ?? '';
  let name = escapeMd(message.author.username);
  if (mine) {
    if (!text.startsWith(STAFF_REPLY_HEADING)) return { text: `-# ${text.split('\n')[0]} · ${time}`, files, counts: false };
    name = 'Staff';
    text = text.slice(STAFF_REPLY_HEADING.length).trim();
  }
  const parts = [text, ...forwarded.map((m) => `[forwarded message]${m.content ? `\n${m.content}` : ''}`), ...[...(message.stickers?.values() ?? [])].map((s) => `[sticker: ${s.name}]`)];
  if (message.poll) parts.push(`[poll: ${message.poll.question?.text ?? ''}]`);
  let body = parts.filter(Boolean).join('\n');
  if (!body && files.length === 0) {
    body = message.embeds.map((e) => [e.title, e.description].filter(Boolean).join('\n')).filter(Boolean).join('\n') || '[a message the bot cannot read]';
  }
  const edited = message.editedTimestamp && !mine ? ' (edited)' : '';
  return { text: `**${name}** · ${time}${edited}${body ? `\n${body}` : ''}`, files, counts: true };
}

async function sendTranscriptFiles(message, entry, thread) {
  const limit = uploadLimitBytes(thread.guild);
  const ready = [];
  const left = [];
  for (const file of entry.files) {
    const name = file.name || 'file';
    if ((file.size ?? 0) > limit) {
      left.push(name);
      continue;
    }
    try {
      const attachment = await fetchFile(file.url);
      ready.push({ attachment, name, size: attachment.length });
    } catch {
      left.push(name);
    }
  }
  const [first = '', ...rest] = chunkLines(entry.text.split('\n'), 1900);
  let caption = first;
  let copied = 0;
  const send = async (group) => {
    await thread.send({ content: caption, files: group.map(({ attachment, name }) => ({ attachment, name })), allowedMentions: { parse: [] } });
    caption = '';
    copied += group.length;
  };
  for (const group of groupForUpload(ready, limit)) {
    try {
      await send(group);
    } catch (err) {
      if (err.code !== 40005) throw err;
      for (const one of group) {
        try {
          await send([one]);
        } catch (single) {
          if (single.code !== 40005) throw single;
          left.push(one.name);
        }
      }
    }
  }
  for (const chunk of [caption, ...rest].filter(Boolean)) await thread.send({ content: chunk, allowedMentions: { parse: [] } });
  if (left.length > 0) {
    const names = left.map((name) => `• ${escapeMd(name)}`).join('\n');
    await thread.send({ content: `⚠️ Could not copy these files (the limit is ${toMb(limit)}), so the original message is forwarded below:\n${names}`.slice(0, 2000), allowedMentions: { parse: [] } });
    await forwardMessage(message, thread).catch((err) => console.warn(`Could not forward a message with large files to the transcript: ${err.message}`));
  }
  return copied;
}

function transcriptFields(record) {
  const fields = [
    { name: 'Opened by', value: `<@${record.userId}> (${escapeMd(record.username)})`, inline: true },
    { name: 'Opened', value: discordTime(record.openedAt), inline: true },
    { name: 'Closed', value: record.closedAt ? discordTime(record.closedAt) : 'Still open', inline: true },
    { name: 'Closed by', value: record.closedAt ? record.closedBy : '-', inline: true },
    { name: 'Messages', value: String(record.messages), inline: true },
    { name: 'Files and links', value: `${record.files} file(s), ${record.links} link(s)`, inline: true },
  ];
  if (record.note) fields.push({ name: 'Staff note', value: record.note });
  return fields;
}

function noteClosing(record, messages) {
  for (const message of messages) {
    if (message.author.id !== client.user.id) continue;
    if (message.content.startsWith('🔓')) record.closedAt = null;
    if (!message.content.startsWith('🔒')) continue;
    record.closedAt = message.createdTimestamp;
    record.closedBy = message.content.startsWith(`🔒 <@${record.userId}>`) ? 'The person who opened it' : 'Staff';
  }
}

async function copyToTranscript(record, entries, post) {
  let waiting = [];
  let lastId = record.lastId;
  const flush = async () => {
    if (waiting.length > 0) await post.send({ content: waiting.join('\n\n'), allowedMentions: { parse: [] } });
    waiting = [];
    record.lastId = lastId;
    saveState();
  };
  for (const { message, ...entry } of entries) {
    const alone = entry.files.length > 0 || entry.text.length > 1900;
    const size = waiting.reduce((total, text) => total + text.length + 2, 0);
    if (alone || size + entry.text.length > 1900) await flush();
    if (entry.files.length > 0) {
      record.files += await sendTranscriptFiles(message, entry, post);
    } else if (alone) {
      for (const chunk of chunkLines(entry.text.split('\n'), 1900)) await post.send({ content: chunk, allowedMentions: { parse: [] } });
    } else if (entry.text) {
      waiting.push(entry.text);
    }
    if (entry.counts) {
      record.messages += 1;
      record.links += (entry.text.match(/https?:\/\/[^\s<>]+/gi) ?? []).length;
    }
    lastId = message.id;
    if (alone) await flush();
  }
  await flush();
}

const gone = (err) => {
  if (err.code === 10003 || err.code === 10008) return null;
  throw err;
};

// Copies a ticket to a forum post. If it is already in that post, only what is new gets added.
// Returns null when there is no post to use yet. One transcript at a time, so two tickets never mix in one post.
function saveAppealTranscript(ticket, { post = null, note = null } = {}) {
  return withLock('transcripts', async () => {
    const { key, userId } = readAppealTopic(ticket) ?? {};
    let record = state.appealTranscripts[ticket.id];
    let target = post;
    let header = null;
    if (record && (!post || post.id === record.postId)) {
      target ??= await client.channels.fetch(record.postId).catch(gone);
      header = target ? await target.messages.fetch({ message: record.headerId, force: true }).catch(gone) : null;
    }
    if (!header) record = null;
    if (!target || (!record && !post)) return null;

    const messages = await messagesAfter(ticket, record?.lastId ?? '0');
    const entries = messages.map((message) => ({ message, ...(message.system ? { text: '', files: [], counts: false } : transcriptEntry(message)) }));
    const isNew = !record;
    const added = entries.some((entry) => entry.counts || entry.files.length > 0);
    if (isNew) {
      const user = await client.users.fetch(userId).catch(() => null);
      const card = messages.find(isAppealCard)?.embeds[0];
      const type = APPEAL_TYPES[key];
      record = {
        postId: target.id, headerId: null, userId, username: user?.username ?? 'unknown', openedAt: ticket.createdTimestamp,
        closedAt: null, closedBy: 'Staff', messages: 0, files: 0, links: 0, note: null, lastId: '0',
      };
      header = await target.send({
        embeds: [
          {
            title: `📄 ${ticket.name}`,
            description: `**${type.label} Appeal**\n\n${card?.description ?? 'The form at the top of this ticket was deleted.'}`,
            color: type.color,
            fields: transcriptFields(record),
            footer: { text: `User ID ${userId}` },
          },
        ],
        allowedMentions: { parse: [] },
      });
      record.headerId = header.id;
      state.appealTranscripts[ticket.id] = record;
      saveState();
    } else if (added) {
      await target.send({ content: `📄 **${escapeMd(ticket.name)}** (continued) · [first part](${header.url})`, allowedMentions: { parse: [] } });
    }

    if (isNew || added) {
      await copyToTranscript(record, entries, target);
      await target.send({ content: `-# 🔚 End of ${escapeMd(ticket.name)}`, allowedMentions: { parse: [] } });
    } else if (messages.length > 0) {
      record.lastId = messages.at(-1).id;
    }
    noteClosing(record, messages);
    if (note) record.note = note;
    saveState();
    await header.edit({ embeds: [{ ...header.embeds[0]?.toJSON(), fields: transcriptFields(record) }], allowedMentions: { parse: [] } });
    return { post: target, header, record, changed: isNew || added };
  });
}

async function appealForum() {
  const forum = await client.channels.fetch(config.appealTranscriptChannelId).catch(() => null);
  if (forum?.type !== ChannelType.GuildForum) throw new Error('APPEAL_TRANSCRIPT_CHANNEL_ID is not a forum channel I can see. Please tell an admin.');
  return forum;
}

// Posts named after this kind of appeal come first, for example "In-Game Ban" in gs-banned-001.
async function transcriptPosts(forum, ticket) {
  const label = APPEAL_TYPES[readAppealTopic(ticket)?.key]?.label;
  const fits = (post) => Boolean(label) && tagKey(post.name).includes(tagKey(label));
  return [...(await forumPosts(forum))].sort((a, b) => Number(fits(b)) - Number(fits(a)));
}

async function autocompleteTranscriptPosts(interaction) {
  const focused = interaction.options.getFocused(true);
  if (focused.name !== 'post' || !isAppealStaff(interaction)) return interaction.respond([]);
  const typed = String(focused.value ?? '').trim().toLowerCase();
  const posts = (await transcriptPosts(await appealForum(), interaction.channel)).filter((post) => post.name.toLowerCase().includes(typed));
  return interaction.respond(posts.slice(0, 25).map((post) => ({ name: post.name.slice(0, 100), value: post.id })));
}

async function runTranscriptCommand(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (!isAppealStaff(interaction)) {
    await interaction.editReply('Only staff can save transcripts.');
    return;
  }
  const picked = interaction.options.getChannel('ticket');
  const ticket = picked ? (client.channels.cache.get(picked.id) ?? picked) : interaction.channel;
  if (!readAppealTopic(ticket)) {
    await interaction.editReply('That is not an appeal ticket, so nothing was saved. Run this inside the ticket, or pick the ticket in the "ticket" option.');
    return;
  }
  const forum = await appealForum();
  const value = interaction.options.getString('post');
  const post = await findForumPost(forum, value);
  if (!post) {
    await interaction.editReply(`I can't find a post called "${value}" in <#${forum.id}>. Pick one from the list.`);
    return;
  }
  await saveAndTell(interaction, ticket, post, interaction.options.getString('note')?.trim() || null);
}

async function askForTranscriptPost(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (!readAppealTopic(interaction.channel)) {
    await interaction.editReply("This channel's topic was changed, so I can't tell whose appeal it is. Nothing was saved.");
    return;
  }
  const forum = await appealForum();
  const posts = await transcriptPosts(forum, interaction.channel);
  if (posts.length === 0) {
    await interaction.editReply(`There are no posts in <#${forum.id}> yet. Make one for each kind of appeal first, for example "In-Game Ban".`);
    return;
  }
  await interaction.editReply({
    content: `Where should the transcript of **${interaction.channel.name}** go?${posts.length > 25 ? ` These are the first 25 posts. Use /${TRANSCRIPT_COMMAND_NAME} to search all of them.` : ''}`,
    components: [
      {
        type: 1,
        components: [
          {
            type: 3,
            custom_id: 'appeal:post:pick',
            placeholder: 'Pick a post',
            options: posts.slice(0, 25).map((post) => ({ label: post.name.slice(0, 100), value: post.id })),
          },
        ],
      },
    ],
  });
}

async function saveToPickedPost(interaction) {
  await interaction.update({ content: '📄 Saving the transcript…', components: [] });
  const post = await findForumPost(await appealForum(), interaction.values[0]);
  if (!post) {
    await interaction.editReply('That post was deleted. Press Save transcript again and pick another one.');
    return;
  }
  await saveAndTell(interaction, interaction.channel, post, null);
}

async function saveAndTell(interaction, ticket, post, note) {
  if (post.locked && !post.permissionsFor(client.user)?.has(PermissionFlagsBits.ManageThreads)) {
    await interaction.editReply(`<#${post.id}> is locked, so I can't post in it. Unlock it, or give me Manage Threads in the transcript forum.`);
    return;
  }
  let result;
  try {
    result = await saveAppealTranscript(ticket, { post, note });
  } catch (err) {
    console.error(`Could not save the transcript of #${ticket.name}:`, err);
    const reason = err.code === 50001 || err.code === 50013 ? 'I need Send Messages in Posts, Embed Links, Attach Files and Read Message History in the transcript forum.' : err.message;
    await interaction.editReply(`The transcript of **${ticket.name}** is not complete: ${reason}\nTry again with the same post, and I'll continue where I stopped.`);
    return;
  }
  const { record, header, changed } = result;
  await logStaffAction(interaction, ticket.name, `saved the transcript to <#${post.id}>`);
  await interaction.editReply(
    changed
      ? `✅ Saved **${ticket.name}** to <#${post.id}>: ${record.messages} message(s), ${record.files} file(s), ${record.links} link(s).\n${header.url}`
      : `Everything in **${ticket.name}** is already saved${note ? ', so I only updated the note' : ''}: ${header.url}`,
  );
}

async function reopenAppealTicket(interaction, userId) {
  await interaction.deferUpdate();
  const allow = Object.fromEntries(TICKET_MEMBER_PERMISSIONS.map((name) => [name, true]));
  await interaction.channel.permissionOverwrites.edit(userId, allow, { type: OverwriteType.Member, reason: `Ticket reopened by ${interaction.user.username}` });
  // The person can read this message again now, so the line about the transcript goes away.
  await interaction.editReply({ content: interaction.message.content.split('\n')[0], components: [], allowedMentions: { parse: [] } });
  await logStaffAction(interaction, interaction.channel.name, 'reopened the ticket');
  await interaction.channel.send({
    content: `🔓 The staff reopened this ticket. <@${userId}>, you can see it again.`,
    components: [openTicketButtons(userId)],
    allowedMentions: { users: [userId] },
  });
}

async function deleteAppealTicket(interaction, userId, { withoutTranscript = false } = {}) {
  const { channel } = interaction;
  const { name } = channel;
  if (isAppealOpen(channel, userId)) {
    await interaction.reply({ content: 'This ticket is open. Close it first, then delete it.', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferUpdate();
  if (config.appealTranscriptChannelId && !withoutTranscript) {
    const refuse = (content) =>
      interaction.followUp({
        content,
        components: [{ type: 1, components: [...transcriptButton(userId), appealButton('forcedelete', 'Delete without saving', 4, userId)] }],
        flags: MessageFlags.Ephemeral,
      });
    try {
      // Messages from after the last save are added first.
      const saved = state.appealTranscripts[channel.id] ? await saveAppealTranscript(channel) : null;
      if (!saved) {
        await refuse("This ticket has no transcript yet, so I didn't delete it. Save the transcript first, or delete the ticket without one. Deleting can't be undone.");
        return;
      }
    } catch (err) {
      console.error(`Could not finish the transcript of #${name}, so it was not deleted:`, err);
      await refuse("I couldn't add the newest messages to the transcript, so I didn't delete this ticket. Check my permissions in the transcript forum and try again.");
      return;
    }
  }
  await channel.delete(`Ticket deleted by ${interaction.user.username}`);
  await logStaffAction(interaction, name, withoutTranscript ? 'deleted the ticket without saving the transcript' : 'deleted the ticket');
}

function checkAppeals(readyClient) {
  const guild = appealsGuild(readyClient);
  if (!guild) {
    console.warn("Warning: the bot can't find any of the APPEAL_ categories, so appeal tickets are off. Is the bot in that server, and are the IDs right?");
    return;
  }
  const places = [];
  for (const [key, t] of Object.entries(APPEAL_TYPES)) {
    const id = config.appealCategoryIds[key];
    const category = readyClient.channels.cache.get(id);
    if (category?.type !== ChannelType.GuildCategory || category.guild.id !== guild.id) {
      console.warn(`Warning: the category for ${t.label} appeals (${id}) is not a category the bot can see in ${guild.name}, so those appeals can't be opened.`);
      continue;
    }
    places.push(`${t.code}-001 in "${category.name}"`);
  }
  for (const id of config.appealStaffRoleIds) {
    if (!guild.roles.cache.has(id)) console.warn(`Warning: APPEAL_STAFF_ROLE_IDS has ${id}, but ${guild.name} has no role with that ID.`);
  }
  const needed = ['ManageChannels', 'ManageRoles', ...TICKET_MEMBER_PERMISSIONS];
  if (guild.members.me && !guild.members.me.permissions.has(needed)) {
    console.warn(
      `Warning: in ${guild.name} the bot needs View Channels, Manage Channels, Manage Roles, Send Messages, Embed Links, Attach Files ` +
        'and Read Message History, or it can\'t make and close appeal tickets.',
    );
  }
  console.log(`Appeal tickets: on in ${guild.name} (${places.join(', ')}). Post the buttons once with /${APPEAL_PANEL_COMMAND_NAME}.`);
  const cannotBlock = TICKET_STAFF_BLOCKED.filter((name) => guild.members.me && !guild.members.me.permissions.has(name));
  if (cannotBlock.length > 0) {
    console.warn(
      `Warning: the bot doesn't have ${cannotBlock.join(', ')} in ${guild.name}, so it can't block that for staff in tickets. ` +
        'Staff who do it by accident would show their name.',
    );
  }
  checkAppealLog(guild);
  checkAppealTranscripts(readyClient);
  if (config.appealPingRoleId) checkAppealPings(guild);
}

function checkAppealTranscripts(readyClient) {
  const id = config.appealTranscriptChannelId;
  if (!id) {
    console.log(`Appeal transcripts: off. Set APPEAL_TRANSCRIPT_CHANNEL_ID to a staff-only forum channel to turn on /${TRANSCRIPT_COMMAND_NAME}.`);
    return;
  }
  const forum = readyClient.channels.cache.get(id);
  if (forum?.type !== ChannelType.GuildForum) {
    console.warn(`Warning: APPEAL_TRANSCRIPT_CHANNEL_ID ${id} is not a forum channel the bot can see, so transcripts can't be saved.`);
    return;
  }
  if (forum.permissionsFor(forum.guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel)) {
    console.warn(`Warning: everyone can see the forum #${forum.name}, and it has the full appeals. Hide it from @everyone.`);
  }
  const needed = ['ViewChannel', 'SendMessagesInThreads', 'EmbedLinks', 'AttachFiles', 'ReadMessageHistory'];
  if (forum.guild.members.me && !forum.permissionsFor(forum.guild.members.me)?.has(needed)) {
    console.warn(`Warning: in the forum #${forum.name} the bot needs View Channel, Send Messages in Posts, Embed Links, Attach Files and Read Message History.`);
  }
  console.log(`Appeal transcripts: on. Staff save tickets with /${TRANSCRIPT_COMMAND_NAME} to a post in the forum #${forum.name} (upload limit ${toMb(uploadLimitBytes(forum.guild))}).`);
}

function checkAppealLog(guild) {
  if (!config.appealLogChannelId) {
    console.log('Appeal log: only here in the Railway logs. Set APPEAL_LOG_CHANNEL_ID to a staff-only channel to see there which moderator replied.');
    return;
  }
  const log = guild.channels.cache.get(config.appealLogChannelId);
  if (!log?.isTextBased?.()) {
    console.warn(`Warning: APPEAL_LOG_CHANNEL_ID ${config.appealLogChannelId} is not a text channel the bot can see in ${guild.name}.`);
    return;
  }
  if (log.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel)) {
    console.warn(`Warning: everyone can see #${log.name}, and it shows which moderator replied. Hide it from @everyone.`);
  }
  if (guild.members.me && !log.permissionsFor(guild.members.me)?.has(['ViewChannel', 'SendMessages', 'EmbedLinks'])) {
    console.warn(`Warning: the bot needs View Channel, Send Messages and Embed Links in #${log.name}.`);
  }
  console.log(`Appeal log: #${log.name} shows which moderator replied, closed, reopened or deleted.`);
}

function checkAppealPings(guild) {
  const role = guild.roles.cache.get(config.appealPingRoleId);
  if (!role) {
    console.warn(`Warning: APPEAL_PING_ROLE_ID is ${config.appealPingRoleId}, but ${guild.name} has no role with that ID, so nobody gets pinged for new appeals.`);
    return;
  }
  if (!role.editable) {
    console.warn(`Warning: the bot can't give out @${role.name}. It needs Manage Roles, and its own role has to be above @${role.name} in Server Settings -> Roles.`);
  }
  if (!role.mentionable && guild.members.me && !guild.members.me.permissions.has(PermissionFlagsBits.MentionEveryone)) {
    console.warn(`Warning: the bot needs "Mention @everyone, @here, and All Roles" in ${guild.name}, or new appeals can't ping @${role.name}.`);
  }
  console.log(`Appeal pings: on. Staff turn pings for @${role.name} on or off with the button from /${APPEAL_PING_PANEL_COMMAND_NAME}.`);
}

client.once(Events.ClientReady, async (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}.`);
  if (process.env.RAILWAY_VOLUME_MOUNT_PATH) {
    console.log(`state.json is saved on the Railway volume: ${STATE_FILE}`);
  } else if (process.env.RAILWAY_SERVICE_ID) {
    console.warn('Warning: this Railway service has no volume, so state.json is wiped on every redeploy and /ticket-files forgets what it already copied. Add a volume to the service with the mount path /data.');
  }

  if (filesEnabled) {
    const watchedNames = [];
    for (const id of config.ticketParentIds) {
      const parent = readyClient.channels.cache.get(id);
      if (!parent) {
        console.warn(`Warning: the bot can't find a category or channel with ID ${id}. Is the bot in that server, and is the ID right?`);
        watchedNames.push(id);
      } else {
        watchedNames.push(isHidden(parent) ? `hidden category ${id}` : parent.name);
      }
    }
    const noun = watchedNames.length === 1 ? 'category' : 'categories';
    console.log(`Ticket ${noun} (${watchedNames.length}): ${watchedNames.join(', ')}`);
    try {
      await checkFileCopier(readyClient);
    } catch (err) {
      console.error('Starting the ticket file copier failed:', err);
    }
  }
  if (bugEnabled) {
    try {
      await checkBugReports(readyClient);
    } catch (err) {
      console.error('Starting bug reports failed:', err);
    }
  }
  if (commandOnlyEnabled) {
    try {
      await checkCommandOnlyChannels(readyClient);
    } catch (err) {
      console.error('Checking the command-only channels failed:', err);
    }
  }
  if (videoPingEnabled) {
    try {
      checkVideoPing(readyClient);
    } catch (err) {
      console.error('Checking /video-ping failed:', err);
    }
  }
  if (appealsEnabled) {
    try {
      checkAppeals(readyClient);
    } catch (err) {
      console.error('Checking the appeal tickets failed:', err);
    }
  }
  await registerCommands(readyClient);
  if (filesEnabled) {
    try {
      await forgetDeletedTickets(readyClient);
    } catch (err) {
      console.error('Checking for deleted tickets failed:', err);
    }
  }
});

if (filesEnabled) {
  client.on(Events.MessageCreate, (message) => {
    if (!message.guild) return;
    handleTicketMessage(message).catch((err) => console.error('Could not copy files from a ticket message:', err));
  });
  client.on(Events.ChannelDelete, (channel) => {
    handleTicketGone(channel.id).catch((err) => console.error('Ticket cleanup failed:', err));
  });
  client.on(Events.ThreadDelete, (thread) => {
    handleTicketGone(thread.id).catch((err) => console.error('Ticket cleanup failed:', err));
  });
}

if (commandOnlyEnabled) {
  client.on(Events.MessageCreate, (message) => {
    enforceCommandOnly(message).catch((err) => console.error('Could not check a message in a command-only channel:', err));
  });
}

if (filesEnabled || bugEnabled) {
  client.on(Events.InteractionCreate, (interaction) => {
    if (bugEnabled && isBugInteraction(interaction)) {
      handleBugInteraction(interaction).catch(async (err) => {
        console.error('A /bug report failed:', err);
        const noAccess = err.code === 50001 || err.code === 50013;
        const text = String(interaction.customId).startsWith('bug:status:')
          ? `Could not change the status: ${noAccess ? 'I am missing permissions in this channel.' : err.message}`
          : noAccess
            ? "I can't post in the bug report channel right now, so your report was not sent. Please tell the staff."
            : `Something went wrong, so your report was not sent: ${err.message}`;
        if (interaction.deferred || interaction.replied) await interaction.editReply(text).catch(() => {});
        else await interaction.reply({ content: text, flags: MessageFlags.Ephemeral }).catch(() => {});
      });
      return;
    }
    if (!filesEnabled || interaction.commandName !== FILES_COMMAND_NAME) return;
    if (interaction.isAutocomplete?.()) {
      autocompletePosts(interaction).catch((err) => {
        console.error('Listing forum posts for /ticket-files failed:', err);
        interaction.respond([]).catch(() => {});
      });
      return;
    }
    if (!interaction.isChatInputCommand?.()) return;
    runFilesCommand(interaction).catch(async (err) => {
      console.error('/ticket-files failed:', err);
      const text =
        err.code === 50001 || err.code === 50013
          ? 'I cannot read that ticket or post in the transcript channel. Check my permissions (see the guide).'
          : `Something went wrong: ${err.message}`;
      if (interaction.deferred || interaction.replied) await interaction.editReply(text).catch(() => {});
      else await interaction.reply({ content: text, flags: MessageFlags.Ephemeral }).catch(() => {});
    });
  });
}

if (videoPingEnabled) {
  client.on(Events.InteractionCreate, (interaction) => {
    if (!interaction.isChatInputCommand?.() || interaction.commandName !== VIDEO_PING_COMMAND_NAME) return;
    runVideoPing(interaction).catch(async (err) => {
      console.error('/video-ping failed:', err);
      const text = `The ping was not sent: ${err.code === 50001 || err.code === 50013 ? "I can't post in this channel." : err.message}`;
      if (interaction.deferred || interaction.replied) await interaction.editReply(text).catch(() => {});
      else await interaction.reply({ content: text, flags: MessageFlags.Ephemeral }).catch(() => {});
    });
  });
}

if (appealsEnabled) {
  client.on(Events.ChannelDelete, (channel) => {
    if (!state.appealTranscripts[channel.id]) return;
    delete state.appealTranscripts[channel.id];
    saveState();
  });
  client.on(Events.InteractionCreate, (interaction) => {
    if (interaction.isAutocomplete?.() && interaction.commandName === TRANSCRIPT_COMMAND_NAME) {
      autocompleteTranscriptPosts(interaction).catch((err) => {
        console.error('Listing forum posts for /transcript failed:', err);
        interaction.respond([]).catch(() => {});
      });
      return;
    }
    if (!isAppealInteraction(interaction)) return;
    handleAppealInteraction(interaction).catch(async (err) => {
      console.error('An appeal ticket action failed:', err);
      const content = appealErrorText(interaction, err);
      if (interaction.isModalSubmit?.() && interaction.deferred) await interaction.editReply(content).catch(() => {});
      else if (interaction.deferred || interaction.replied) await interaction.followUp({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
      else await interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
    });
  });
}

client.on(Events.Error, (err) => console.error('Discord client error:', err));
client.on(Events.Warn, (message) => console.warn('Discord warning:', message));
process.on('unhandledRejection', (err) => console.error('Unhandled error:', err));

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    console.log(`${signal} received, shutting down.`);
    Promise.resolve(client.destroy()).finally(() => process.exit(0));
  });
}

client.login(config.token).catch((err) => {
  if (err.code === 'DisallowedIntents' || /disallowed intents|privileged intent/i.test(err.message)) {
    console.error(
      'Login failed: the ticket files feature needs "Message Content Intent". Turn it on in the Developer Portal ' +
        '(your app -> Bot -> Privileged Gateway Intents), or leave TRANSCRIPT_CHANNEL_ID empty to switch the feature off.',
    );
    process.exit(EXIT_CONFIG_ERROR);
  }
  if (err.code === 'TokenInvalid' || /token/i.test(err.message)) {
    console.error('Login failed: the bot token is wrong. Reset it (Developer Portal -> Bot -> Reset Token) and update DISCORD_TOKEN in .env.');
    process.exit(EXIT_CONFIG_ERROR);
  }
  console.error(`Login failed: ${err.message}`);
  process.exit(1);
});
