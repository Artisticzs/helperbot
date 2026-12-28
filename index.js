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
  mainServerInvite: splitList(process.env.MAIN_SERVER_INVITE)[0] ?? '',
};
if (/^(www\.)?discord\.(gg|com)\//i.test(config.mainServerInvite)) config.mainServerInvite = `https://${config.mainServerInvite}`;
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
state.appealDecisions ??= {};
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
  if (appealGuild) add(appealGuild.id, sendDraftCommand());

  for (const [guildId, commands] of byGuild) {
    const names = commands.map((c) => (c.type === 3 ? `"${c.name}"` : `/${c.name}`)).join(' and ');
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
const SEND_DRAFT_COMMAND_NAME = 'Send to appeal ticket';
// "code" is the start of the ticket channel's name, for example gs-banned-0001. Ticket names may only use lowercase letters, numbers and dashes.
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

// Shows up when staff right-click (or hold) a message -> Apps.
function sendDraftCommand() {
  return { type: 3, name: SEND_DRAFT_COMMAND_NAME, defaultMemberPermissions: PermissionFlagsBits.ManageMessages, contexts: [0] };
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

const quote = (text) => text.replace(/\n{3,}/g, '\n\n').split('\n').map((line) => `> ${line}`).join('\n');

function appealAnswers(t, appeal) {
  const build = (style) =>
    [
      `**👤 ${t.where === 'Discord' ? 'Discord' : 'In-game'} username**\n${style(escapeMd(appeal.username))}`,
      `**📄 ${t.notice === 'ban' ? 'Ban' : 'Warning'} notice**\n${style(appeal.notice)}`,
      `**💬 Why the ${t.notice} should be removed**\n${style(appeal.reason)}`,
    ].join('\n\n');
  const quoted = build(quote);
  return quoted.length <= 3900 ? quoted : build((text) => text);
}

function appealNotice() {
  return {
    title: '📨 Your appeal has been delivered',
    description: 'Please be patient while our team reviews it.',
    color: 0x5865f2,
    fields: [
      {
        name: '📩 Keep your DMs open',
        value: "We'll also send you our decision by DM. To allow it, open the server menu → **Privacy Settings** → **Direct Messages**.",
      },
      { name: '📎 More proof?', value: 'Post your pictures, videos or links in this ticket.' },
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
    description: appealAnswers(t, appeal),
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
const staffMenuButtons = (userId) => [
  {
    type: 1,
    components: [
      appealButton('reply', 'Reply', 1, userId),
      appealButton('accept', 'Appeal accepted', 3, userId),
      appealButton('reject', 'Appeal rejected', 4, userId),
    ],
  },
  { type: 1, components: [appealButton('ask', 'Ask to close', 2, userId), ...transcriptButton(userId), appealButton('close', 'Close ticket', 2, userId)] },
];
const closedTicketButtons = (userId) => ({
  type: 1,
  components: [...transcriptButton(userId), appealButton('reopen', 'Reopen', 2, userId), appealButton('delete', 'Delete ticket', 4, userId)],
});

function isAppealInteraction(interaction) {
  if (interaction.isMessageContextMenuCommand?.()) return interaction.commandName === SEND_DRAFT_COMMAND_NAME;
  if (interaction.isChatInputCommand?.()) return [APPEAL_PANEL_COMMAND_NAME, APPEAL_PING_PANEL_COMMAND_NAME, TRANSCRIPT_COMMAND_NAME].includes(interaction.commandName);
  return Boolean((interaction.isButton?.() || interaction.isStringSelectMenu?.() || interaction.isModalSubmit?.()) && String(interaction.customId).startsWith('appeal:'));
}

const isAppealStaff = (interaction) =>
  hasAnyRole(interaction, config.appealStaffRoleIds) || Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels));

async function handleAppealInteraction(interaction) {
  if (interaction.isMessageContextMenuCommand?.()) return askForDraftTicket(interaction);
  if (interaction.isChatInputCommand?.()) return interaction.commandName === TRANSCRIPT_COMMAND_NAME ? runTranscriptCommand(interaction) : postAppealPanel(interaction);
  const [, action, value] = String(interaction.customId).split(':');
  if (action === 'form') return createAppealTicket(interaction, value);
  if (action === 'open') return openAppealForm(interaction, value);
  if (action === 'pings') return toggleAppealPings(interaction);
  // The person who opened the ticket may close it. Everything else is for staff.
  const mayClose = ['askclose', 'close', 'keepopen'].includes(action) && interaction.user.id === value;
  if (!mayClose && !isAppealStaff(interaction)) {
    await interaction.reply({ content: 'This button is only for the staff. You can write your message in this ticket as usual.', flags: MessageFlags.Ephemeral });
    return undefined;
  }
  if (action === 'menu') return openStaffMenu(interaction, value);
  if (action === 'reply') return openStaffReplyForm(interaction, value);
  if (action === 'send') return sendStaffReply(interaction, value);
  if (action === 'draft') return sendDraft(interaction, value);
  if (action === 'accept' || action === 'reject') return openDecisionForm(interaction, action, value);
  if (action === 'accepted' || action === 'rejected') return sendDecision(interaction, action, value);
  if (action === 'ask') return askIfDone(interaction, value);
  if (action === 'keepopen') return keepTicketOpen(interaction, value);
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
  if (interaction.commandName === SEND_DRAFT_COMMAND_NAME || /^appeal:(send|draft|accepted|rejected):/.test(interaction.customId)) {
    return `Your message was not sent: ${err.code === 50001 || err.code === 50013 ? "I can't post in this channel." : err.message}`;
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
        name: `${type.code}-${String(number).padStart(4, '0')}`,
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
        `<@${user.id}>` +
        (pingRoleId ? `\n-# New ${type.label} appeal for <@&${pingRoleId}>` : ''),
      embeds: [appealNotice(), appealCard(key, appeal)],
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
      ? `### 🔒 ${interaction.channel.name}\n` +
        '- **Reply**: the bot posts your message, without your name\n' +
        '- **Appeal accepted / rejected**: posts the decision here and sends it to their DMs\n' +
        '- **Ask to close**: asks them if they need anything else, with Close and Cancel buttons\n' +
        '-# Only you can see this menu.'
      : 'This ticket is closed. To open it again, press Reopen under the closing message.',
    components: isOpen ? staffMenuButtons(userId) : [],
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
        description: 'Your name is not shown. GIF links and emoji names like :smile: work too.',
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

const STAFF_NAME = 'NXCROPOLIS Moderator Representative';
const STAFF_REPLY_HEADING = `### ${STAFF_NAME}:`;
// Older tickets still have the headings from before.
const STAFF_REPLY_HEADINGS = [STAFF_REPLY_HEADING, `**${STAFF_NAME}:**`, '**Staff**'];

// A bot can't use emojis from servers it is not in, but it can use its own. So an emoji from somewhere else is added to the bot once and used from there.
let defaultEmojiNames = null;
function defaultEmojis() {
  if (!defaultEmojiNames) {
    defaultEmojiNames = new Map();
    for (const entry of DEFAULT_EMOJIS.split('|')) {
      const [emoji, ...names] = entry.split(' ');
      for (const name of names) defaultEmojiNames.set(name, emoji);
    }
  }
  return defaultEmojiNames;
}

let ownEmojisLoaded = false;
async function usableEmoji(guild, whole, animated, name, id) {
  if (guild.emojis.cache.has(id)) return whole;
  try {
    const own = client.application.emojis;
    if (!ownEmojisLoaded) {
      await own.fetch();
      ownEmojisLoaded = true;
    }
    if (own.cache.has(id)) return whole;
    const ownName = `${name.slice(0, 21)}_${id.slice(-10)}`;
    const emoji =
      own.cache.find((e) => e.name === ownName) ??
      (await own.create({ attachment: await fetchFile(`https://cdn.discordapp.com/emojis/${id}.${animated ? 'gif' : 'png'}?size=96`), name: ownName }));
    return `<${emoji.animated ? 'a' : ''}:${emoji.name}:${emoji.id}>`;
  } catch (err) {
    console.warn(`Could not use the emoji :${name}: (${id}): ${err.message}`);
    return `:${name}:`;
  }
}

async function withEmojis(text, guild) {
  let result = text;
  for (const [whole, a, name, id] of new Map([...text.matchAll(/<(a?):(\w{2,32}):(\d{17,20})>/g)].map((m) => [m[0], m])).values()) {
    result = result.replaceAll(whole, await usableEmoji(guild, whole, a === 'a', name, id));
  }
  // In a form an emoji can only be typed by name. The server's own emojis go first, then the default ones.
  return result.replace(/(?<!<a?|\d):([\w+-]{1,40}):(?!\d)/g, (typed, name) => {
    const emoji = guild.emojis.cache.find((e) => e.name === name) ?? guild.emojis.cache.find((e) => e.name?.toLowerCase() === name.toLowerCase());
    if (emoji) return `<${emoji.animated ? 'a' : ''}:${emoji.name}:${emoji.id}>`;
    return defaultEmojis().get(name.toLowerCase()) ?? typed;
  });
}

const GIF_LINK = /https?:\/\/(?:(?:[\w-]+\.)*(?:tenor\.com|giphy\.com|klipy\.com)\/[^\s<>]+|[^\s<>]+\.gif(?:\?[^\s<>]*)?)(?=\s|$)/gi;

// Discord only shows a GIF without its link when the link is alone in a message, so GIFs are taken out of the text.
function splitGifs(text) {
  const gifs = [...new Set(text.match(GIF_LINK) ?? [])].slice(0, 5);
  let rest = text;
  for (const gif of gifs) rest = rest.replaceAll(gif, '');
  return { gifs, rest: gifs.length > 0 ? rest.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim() : text };
}

async function postAsStaff(channel, text, files) {
  const { gifs, rest } = splitGifs(text);
  const lines = rest ? quote(await withEmojis(rest, channel.guild)).split('\n') : [];
  const chunks = chunkLines(lines, 1940).map((chunk) => (chunk.startsWith('> ') ? chunk : `> ${chunk}`));
  const allowedMentions = { parse: [] };
  await channel.send({ content: `${STAFF_REPLY_HEADING}\n${chunks[0] ?? ''}`.trim(), files, allowedMentions });
  for (const chunk of chunks.slice(1)) await channel.send({ content: `${STAFF_REPLY_HEADING}\n${chunk}`, allowedMentions });
  for (const gif of gifs) await channel.send({ content: gif, allowedMentions });
}

const notAttachedText = (notAttached) =>
  `Your message was sent, but these files could not be attached:\n${notAttached.map((f) => `${escapeMd(f.name)}: ${f.reason}`).join('\n')}`.slice(0, 2000);

const repliedWith = (files) => `replied${files.length > 0 ? ` with ${files.length} file(s)` : ''}`;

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
  await postAsStaff(channel, text, files);
  await logStaffAction(interaction, channel.name, repliedWith(files), text);
  if (notAttached.length > 0) {
    await interaction.editReply(notAttachedText(notAttached));
    return;
  }
  await interaction.deleteReply().catch(() => {});
}

// Staff can also write a message in a staff-only channel, with the emoji, GIF and sticker buttons, and send that one to a ticket.
const drafts = new Map();

async function askForDraftTicket(interaction) {
  const refuse = (content) => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  if (!isAppealStaff(interaction)) return refuse('Only staff can send messages to appeal tickets.');
  const message = interaction.targetMessage;
  if (message.author.id !== interaction.user.id) return refuse('You can only send your own messages to a ticket.');
  const stickers = [...(message.stickers?.values() ?? [])];
  const draft = {
    text: (message.content ?? '').trim(),
    files: [
      ...[...message.attachments.values()].map((a) => ({ name: a.name, size: a.size, url: a.url })),
      // Format 3 is a Lottie animation, which can't be shown as a picture.
      ...stickers.filter((s) => s.format !== 3).map((s) => ({ name: `${s.name.replace(/\W+/g, '_') || 'sticker'}.${s.format === 4 ? 'gif' : 'png'}`, size: 0, url: s.url })),
    ].slice(0, 10),
  };
  if (!draft.text && draft.files.length === 0) return refuse("There is nothing in that message that I can send. Discord's own animated stickers can't be copied.");
  const tickets = [...interaction.guild.channels.cache.values()]
    .filter((channel) => isAppealOpen(channel, readAppealTopic(channel)?.userId))
    .sort((a, b) => (isNewer(a.id, b.id) ? -1 : 1));
  if (tickets.length === 0) return refuse('There are no open appeal tickets right now.');
  if (drafts.size >= 200) drafts.delete(drafts.keys().next().value);
  drafts.set(message.id, draft);
  const isPublic = interaction.channel?.permissionsFor?.(interaction.guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel);
  return interaction.reply({
    content:
      'Which ticket should this message go to? The bot posts it without your name.' +
      (isPublic ? '\n⚠️ Everyone can see this channel, so people can tell who wrote it. Use a staff-only channel for this.' : ''),
    components: [
      {
        type: 1,
        components: [
          {
            type: 3,
            custom_id: `appeal:draft:${message.id}`,
            placeholder: tickets.length > 25 ? 'Pick a ticket (the 25 newest)' : 'Pick a ticket',
            options: tickets.slice(0, 25).map((channel) => ({
              label: channel.name.slice(0, 100),
              value: channel.id,
              description: APPEAL_TYPES[readAppealTopic(channel).key].label,
            })),
          },
        ],
      },
    ],
    flags: MessageFlags.Ephemeral,
  });
}

async function sendDraft(interaction, messageId) {
  const draft = drafts.get(messageId);
  const ticket = client.channels.cache.get(interaction.values[0]);
  await interaction.update({ content: 'Sending…', components: [] });
  if (!draft) {
    await interaction.editReply('That was too long ago, so nothing was sent. Pick "Send to appeal ticket" on your message again.');
    return;
  }
  if (!isAppealOpen(ticket, readAppealTopic(ticket)?.userId)) {
    await interaction.editReply('That ticket was closed in the meantime, so nothing was sent.');
    return;
  }
  drafts.delete(messageId);
  const { files, notAttached } = await downloadUploads(draft.files, uploadLimitBytes(interaction.guild));
  if (!draft.text && files.length === 0) {
    await interaction.editReply('The files could not be copied, so nothing was sent.');
    return;
  }
  await postAsStaff(ticket, draft.text, files);
  await logStaffAction(interaction, ticket.name, repliedWith(files), draft.text);
  await interaction.editReply(notAttached.length > 0 ? notAttachedText(notAttached) : `✅ Sent to <#${ticket.id}>.`);
}

const INVITE_LINK = /^https:\/\/(www\.)?discord\.(gg|com\/invite)\/\S+$/i;

function decisionCard({ accepted, key, note, invite, footer }) {
  const about = key ? `**${APPEAL_TYPES[key].label}** appeal` : 'appeal';
  const quoted = note ? quote(note) : '';
  const parts = [`Your ${about} is **${accepted ? 'accepted' : 'rejected'}**.`];
  if (note) parts.push(`**💬 Message from our team**\n${quoted.length <= 3800 ? quoted : note.slice(0, 3800)}`);
  if (invite) parts.push(INVITE_LINK.test(invite) ? '🔗 You can join our main server again with the button below.' : `🔗 You can join our main server again here: ${invite}`);
  return {
    embeds: [
      {
        author: { name: STAFF_NAME },
        title: accepted ? '✅ Appeal accepted' : '❌ Appeal rejected',
        description: parts.join('\n\n'),
        color: accepted ? 0x57f287 : 0xed4245,
        footer: { text: footer },
        timestamp: new Date().toISOString(),
      },
    ],
    components: invite && INVITE_LINK.test(invite) ? [{ type: 1, components: [{ type: 2, style: 5, label: 'Join our main server', url: invite }] }] : [],
  };
}

const DECISION_TITLE = /^(✅|❌) Appeal (accepted|rejected)$/;
function decisionOf(message) {
  const title = message.embeds.map((embed) => DECISION_TITLE.exec(embed.title ?? '')).find(Boolean);
  // Before the cards, a decision was a normal staff message.
  const line = STAFF_REPLY_HEADINGS.some((h) => message.content.startsWith(h)) && /^(✅|❌) Your appeal is \*\*(accepted|rejected)\*\*\.$/m.exec(message.content);
  return (title || line || [])[2] ?? null;
}

async function openDecisionForm(interaction, action, userId) {
  if (!isAppealOpen(interaction.channel, userId)) {
    await interaction.reply({ content: 'This ticket is closed. Reopen it first.', flags: MessageFlags.Ephemeral });
    return;
  }
  const accepted = action === 'accept';
  const invites = accepted && readAppealTopic(interaction.channel)?.key === 'discordban';
  const form = {
    title: accepted ? 'Accept this appeal' : 'Reject this appeal',
    custom_id: `appeal:${action}ed:${userId}`,
    components: [
      {
        type: 18,
        label: 'Message',
        description: invites
          ? 'Optional. Unban them in the main server first, or the invite link will not work.'
          : 'Optional. Shown under the decision, in the ticket and in their DMs.',
        component: { type: 4, custom_id: 'text', style: 2, required: false, max_length: 1500 },
      },
    ],
  };
  await interaction.showModal({ toJSON: () => form });
}

async function sendDecision(interaction, decision, userId) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const { channel, guild } = interaction;
  // One at a time, so two moderators can't send the same decision twice.
  await withLock(`decision:${channel.id}`, async () => {
    if (!isAppealOpen(channel, userId)) {
      await interaction.editReply('This ticket was closed in the meantime, so nothing was sent. Reopen it first.');
      return;
    }
    if (state.appealDecisions[channel.id] === decision) {
      await interaction.editReply(`This appeal was already ${decision}, so nothing was sent again.`);
      return;
    }
    const accepted = decision === 'accepted';
    const { key } = readAppealTopic(channel) ?? {};
    const note = interaction.fields.getTextInputValue('text').trim();
    const needsInvite = accepted && key === 'discordban';
    const { gifs, rest } = splitGifs(note);
    const card = decisionCard({
      accepted,
      key,
      note: rest && (await withEmojis(rest, guild)),
      invite: needsInvite ? config.mainServerInvite : '',
      footer: `${channel.name} · ${guild.name}`.slice(0, 2048),
    });

    await channel.send({ content: `<@${userId}>`, ...card, allowedMentions: { users: [userId] } });
    state.appealDecisions[channel.id] = decision;
    saveState();
    for (const gif of gifs) await channel.send({ content: gif, allowedMentions: { parse: [] } });

    const dmSent = await dmUser(userId, { content: '📬 We have a decision on your appeal.', ...card, allowedMentions: { parse: [] } });
    if (dmSent) for (const gif of gifs) await dmUser(userId, { content: gif });
    await logStaffAction(interaction, channel.name, `${decision} the appeal${dmSent ? '' : ' (the DM could not be sent)'}`, note || null);

    let reply = `✅ Marked as **${decision}** and posted in this ticket. `;
    reply += dmSent ? 'They also got it by DM.' : "⚠️ I couldn't DM them, because their DMs are closed. Leave the ticket open for a while so they can read it here.";
    if (needsInvite && !config.mainServerInvite) reply += '\n⚠️ There was no invite link in it, because MAIN_SERVER_INVITE is empty in Railway.';
    await interaction.editReply(reply);
  });
}

async function askIfDone(interaction, userId) {
  const { channel } = interaction;
  if (!isAppealOpen(channel, userId)) {
    await interaction.reply({ content: 'This ticket is already closed.', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferUpdate();
  await channel.send({
    content: `<@${userId}>, is there anything else we can help you with? If so, just say so here and a **${STAFF_NAME}** will assist you further.`,
    embeds: [
      {
        title: 'Closing this ticket',
        description:
          "If you don't need anything else, press **Close**. If you still have a question, press **Cancel**.\n" +
          "-# After closing, you won't see this ticket anymore, and only the staff can open it again.",
        color: 0x5865f2,
      },
    ],
    components: [{ type: 1, components: [appealButton('close', 'Close', 4, userId), appealButton('keepopen', 'Cancel', 2, userId)] }],
    allowedMentions: { users: [userId] },
  });
  await logStaffAction(interaction, channel.name, 'asked if the ticket can be closed');
}

async function keepTicketOpen(interaction, userId) {
  const byOpener = interaction.user.id === userId;
  await interaction.update({
    embeds: [
      {
        title: 'This ticket stays open',
        description: byOpener ? `<@${userId}> still needs help. Please write your question here, and we'll get back to you.` : 'The staff kept this ticket open.',
        color: 0x57f287,
      },
    ],
    components: [],
  });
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
  // Close can be pressed in a private menu, or under the question that everyone in the ticket sees.
  const isPrivate = interaction.message.flags.has(MessageFlags.Ephemeral);
  await interaction.editReply(isPrivate ? { content: 'You closed this ticket.', components: [] } : { components: [] });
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

const appealCardOf = (message) => (message.author.id === client.user.id ? message.embeds.find((embed) => embed.title?.endsWith(' Appeal')) : undefined);
const isAppealCard = (message) => Boolean(appealCardOf(message));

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
    const heading = STAFF_REPLY_HEADINGS.find((h) => text.startsWith(h));
    // A GIF that staff sent is a message with only its link.
    const card = decisionOf(message) && message.embeds[0];
    if (card) return { text: `**${STAFF_NAME}** · ${time}\n**${card.title}**\n${card.description}`, files, counts: true };
    if (!heading && !/^https?:\/\/\S+$/.test(text)) return { text: `-# ${text.split('\n')[0]} · ${time}`, files, counts: false };
    name = STAFF_NAME;
    text = text.slice(heading?.length ?? 0).trim();
    if (heading === STAFF_REPLY_HEADING) text = text.replace(/^> ?/gm, '');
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
  if (record.decision) fields.push({ name: 'Decision', value: record.decision });
  if (record.note) fields.push({ name: 'Staff note', value: record.note });
  return fields;
}

function noteClosing(record, messages) {
  for (const message of messages) {
    if (message.author.id !== client.user.id) continue;
    const decision = decisionOf(message);
    if (decision) record.decision = decision === 'accepted' ? '✅ Accepted' : '❌ Rejected';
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
      const card = messages.map(appealCardOf).find(Boolean);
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

// Posts named after this kind of appeal come first, for example "In-Game Ban" in gs-banned-0001.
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
  delete state.appealDecisions[interaction.channel.id];
  saveState();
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
    places.push(`${t.code}-0001 in "${category.name}"`);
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
  if (!config.mainServerInvite) {
    console.warn('Warning: MAIN_SERVER_INVITE is empty, so accepted Discord ban appeals have no invite link. Set it to a permanent invite to your main server.');
  } else if (!INVITE_LINK.test(config.mainServerInvite)) {
    console.warn(`Warning: MAIN_SERVER_INVITE (${config.mainServerInvite}) does not look like a Discord invite, such as https://discord.gg/abc.`);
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
    if (!state.appealTranscripts[channel.id] && !state.appealDecisions[channel.id]) return;
    delete state.appealTranscripts[channel.id];
    delete state.appealDecisions[channel.id];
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

// Default emojis and their names, from emojibase-data 18.0.0 (MIT License, Miles Johnson).
const DEFAULT_EMOJIS = '🇦 regional_indicator_a|🇧 regional_indicator_b|🇨 regional_indicator_c|🇩 regional_indicator_d|🇪 regional_indicator_e|🇫 regional_indicator_f|🇬 regional_indicator_g|🇭 regional_indicator_h|🇮 regional_indicator_i|🇯 regional_indicator_j|🇰 regional_indicator_k|🇱 regional_indicator_l|🇲 regional_indicator_m|🇳 regional_indicator_n|🇴 regional_indicator_o|🇵 regional_indicator_p|🇶 regional_indicator_q|🇷 regional_indicator_r|🇸 regional_indicator_s|🇹 regional_indicator_t|🇺 regional_indicator_u|🇻 regional_indicator_v|🇼 regional_indicator_w|🇽 regional_indicator_x|🇾 regional_indicator_y|🇿 regional_indicator_z|😀 grinning grinning_face|😃 smiley grinning_face_with_big_eyes|😄 smile grinning_face_with_closed_eyes|😁 grin beaming_face|😆 laughing satisfied lol squinting_face|😅 sweat_smile grinning_face_with_sweat|🤣 rofl rolling_on_the_floor_laughing|😂 joy lmao tears_of_joy|🙂 slight_smile slightly_smiling_face|🙃 upside_down upside_down_face|🫠 melting_face melt|😉 wink winking_face|😊 blush smiling_face_with_closed_eyes|😇 innocent halo|🥰 smiling_face_with_3_hearts smiling_face_with_three_hearts|😍 heart_eyes smiling_face_with_heart_eyes|🤩 star_struck|😘 kissing_heart blowing_a_kiss|😗 kissing kissing_face|☺️ relaxed smiling_face|😚 kissing_closed_eyes kissing_face_with_closed_eyes|😙 kissing_smiling_eyes kissing_face_with_smiling_eyes|🥲 smiling_face_with_tear|😋 yum savoring_food|😛 stuck_out_tongue face_with_tongue|😜 stuck_out_tongue_winking_eye|🤪 zany_face zany|😝 stuck_out_tongue_closed_eyes|🤑 money_mouth money_mouth_face|🤗 hugging hugging_face hugs hug|🤭 face_with_hand_over_mouth hand_over_mouth|🫢 face_with_open_eyes_and_hand_over_mouth face_with_open_eyes_hand_over_mouth gasp|🫣 face_with_peeking_eye peek|🤫 shushing_face shush|🤔 thinking thinking_face wtf|🫡 saluting_face salute|🤐 zipper_mouth zipper_mouth_face|🤨 face_with_raised_eyebrow raised_eyebrow|😐 neutral_face neutral|😑 expressionless expressionless_face|😶 no_mouth|🫥 dotted_line_face|😶‍🌫️ face_in_clouds in_clouds|😏 smirk smirking_face smirking|😒 unamused unamused_face|🙄 rolling_eyes face_with_rolling_eyes roll_eyes|😬 grimacing grimacing_face|😮‍💨 face_exhaling exhale exhaling|🤥 lying_face liar lying|🫨 shaking_face shaking|🙂‍↔️ head_shaking_horizontally|🙂‍↕️ head_shaking_vertically|😌 relieved relieved_face|😔 pensive pensive_face|😪 sleepy sleepy_face|🤤 drooling_face drool drooling|😴 sleeping sleeping_face|🫩 face_with_bags_under_eyes face_with_eye_bags|😷 mask medical_mask|🤒 thermometer_face face_with_thermometer|🤕 head_bandage face_with_head_bandage|🤢 nauseated_face sick nauseated|🤮 face_vomiting vomiting_face vomiting|🤧 sneezing_face sneeze sneezing|🥵 hot_face hot|🥶 cold_face cold|🥴 woozy_face woozy|😵 dizzy_face knocked_out|😵‍💫 face_with_spiral_eyes dizzy_eyes|🤯 exploding_head|🤠 cowboy face_with_cowboy_hat cowboy_hat_face cowboy_face|🥳 partying_face hooray partying|🥸 disguised_face disguised|😎 sunglasses smiling_face_with_sunglasses sunglasses_cool too_cool|🤓 nerd nerd_face|🧐 face_with_monocle monocle_face|😕 confused confused_face|🫤 face_with_diagonal_mouth|😟 worried worried_face|🙁 slight_frown slightly_frowning_face|☹️ frowning2 white_frowning_face frowning_face|😮 open_mouth face_with_open_mouth|😯 hushed hushed_face|😲 astonished astonished_face|😳 flushed flushed_face|🫪 distorted_face|🥺 pleading_face pleading|🥹 face_holding_back_tears watery_eyes|😦 frowning|😧 anguished anguished_face|😨 fearful fearful_face|😰 cold_sweat anxious anxious_face|😥 disappointed_relieved sad_relieved_face|😢 cry crying_face|😭 sob loudly_crying_face|😱 scream screaming_in_fear|😖 confounded confounded_face|😣 persevere persevering_face|😞 disappointed disappointed_face|😓 sweat downcast_face|😩 weary weary_face|😫 tired_face tired|🥱 yawning_face yawn yawning|😤 triumph nose_steam|😡 rage pouting_face pout|😠 angry angry_face|🤬 face_with_symbols_over_mouth cursing_face censored face_with_symbols_on_mouth|😈 smiling_imp|👿 imp angry_imp|💀 skull skeleton|☠️ skull_crossbones skull_and_crossbones|💩 poop shit hankey poo pile_of_poo|🤡 clown clown_face|👹 japanese_ogre ogre|👺 japanese_goblin goblin|👻 ghost|👽 alien|👾 space_invader alien_monster|🤖 robot robot_face|😺 smiley_cat grinning_cat|😸 smile_cat grinning_cat_with_closed_eyes|😹 joy_cat tears_of_joy_cat|😻 heart_eyes_cat smiling_cat_with_heart_eyes|😼 smirk_cat wry_smile_cat|😽 kissing_cat|🙀 scream_cat weary_cat|😿 crying_cat_face crying_cat|😾 pouting_cat|🙈 see_no_evil|🙉 hear_no_evil|🙊 speak_no_evil|💌 love_letter|💘 cupid heart_with_arrow|💝 gift_heart heart_with_ribbon|💖 sparkling_heart|💗 heartpulse growing_heart|💓 heartbeat beating_heart|💞 revolving_hearts|💕 two_hearts|💟 heart_decoration|❣️ heart_exclamation heavy_heart_exclamation_mark_ornament heavy_heart_exclamation|💔 broken_heart|❤️‍🔥 heart_on_fire|❤️‍🩹 mending_heart|❤️ heart red_heart|🩷 pink_heart|🧡 orange_heart|💛 yellow_heart|💚 green_heart|💙 blue_heart|🩵 light_blue_heart|💜 purple_heart|🤎 brown_heart|🖤 black_heart|🩶 grey_heart gray_heart|🤍 white_heart|💋 kiss kiss_mark|💯 100|💢 anger|🫯 fight_cloud|💥 boom collision|💫 dizzy|💦 sweat_drops|💨 dash dashing_away|🕳️ hole|💬 speech_balloon|👁️‍🗨️ eye_in_speech_bubble eye_speech_bubble|🗨️ speech_left left_speech_bubble|🗯️ anger_right right_anger_bubble|💭 thought_balloon|💤 zzz|👋 wave waving_hand|🤚 raised_back_of_hand back_of_hand|🖐️ hand_splayed raised_hand_with_fingers_splayed|✋ raised_hand hand high_five|🖖 vulcan vulcan_salute|🫱 rightwards_hand|🫲 leftwards_hand|🫳 palm_down_hand palm_down|🫴 palm_up_hand palm_up|🫷 leftwards_pushing_hand|🫸 rightwards_pushing_hand|👌 ok_hand|🤌 pinched_fingers pinch|🤏 pinching_hand|✌️ v victory_hand victory|🤞 fingers_crossed crossed_fingers|🫰 hand_with_index_finger_and_thumb_crossed|🤟 love_you_gesture|🤘 metal sign_of_the_horns|🤙 call_me call_me_hand|👈 point_left|👉 point_right|👆 point_up_2|🖕 middle_finger fu|👇 point_down|☝️ point_up|🫵 index_pointing_at_the_viewer point_forward|👍 thumbsup +1 thumbup thumbs_up yes|👎 thumbsdown -1 thumbdown thumbs_down|✊ fist raised_fist fist_raised|👊 punch oncoming_fist facepunch fist_oncoming|🤛 left_facing_fist left_fist fist_left|🤜 right_facing_fist right_fist fist_right|👏 clap clapping_hands|🙌 raised_hands raising_hands|🫶 heart_hands|👐 open_hands|🤲 palms_up_together|🤝 handshake shaking_hands|🙏 pray folded_hands|✍️ writing_hand|💅 nail_care nail_polish|🤳 selfie|💪 muscle flexed_biceps right_bicep|🦾 mechanical_arm|🦿 mechanical_leg|🦵 leg|🦶 foot|👂 ear|🦻 ear_with_hearing_aid hearing_aid|👃 nose|🧠 brain|🫀 anatomical_heart|🫁 lungs|🦷 tooth|🦴 bone|👀 eyes|👁️ eye|👅 tongue|👄 lips mouth|🫦 biting_lip|👶 baby|🧒 child|👦 boy|👧 girl|🧑 adult person|👱 blond_haired_person person_with_blond_hair blond_haired|👨 man|🧔 bearded_person person_beard person_bearded|🧔‍♂️ man_beard man_bearded|🧔‍♀️ woman_beard woman_bearded|👨‍🦰 man_red_haired man_red_hair red_haired_man|👨‍🦱 man_curly_haired curly_haired_man|👨‍🦳 man_white_haired white_haired_man|👨‍🦲 man_bald bald_man|👩 woman|👩‍🦰 woman_red_haired red_haired_woman|🧑‍🦰 person_red_hair|👩‍🦱 woman_curly_haired curly_haired_woman|🧑‍🦱 person_curly_hair|👩‍🦳 woman_white_haired white_haired_woman|🧑‍🦳 person_white_hair|👩‍🦲 woman_bald bald_woman|🧑‍🦲 person_bald|👱‍♀️ blond-haired_woman blond_haired_woman blonde_woman woman_blond_haired|👱‍♂️ blond-haired_man blond_haired_man man_blond_haired|🧓 older_adult older_person|👴 older_man old_man|👵 older_woman grandma old_woman|🙍 person_frowning frowning_person|🙍‍♂️ man_frowning frowning_man|🙍‍♀️ woman_frowning frowning_woman|🙎 person_pouting person_with_pouting_face pouting|🙎‍♂️ man_pouting pouting_man|🙎‍♀️ woman_pouting pouting_woman|🙅 person_gesturing_no no_good|🙅‍♂️ man_gesturing_no ng_man no_good_man|🙅‍♀️ woman_gesturing_no ng_woman no_good_woman|🙆 person_gesturing_ok ok_woman ok_person all_good|🙆‍♂️ man_gesturing_ok ok_man|🙆‍♀️ woman_gesturing_ok|💁 person_tipping_hand information_desk_person tipping_hand_person|💁‍♂️ man_tipping_hand sassy_man tipping_hand_man|💁‍♀️ woman_tipping_hand sassy_woman tipping_hand_woman|🙋 person_raising_hand raising_hand|🙋‍♂️ man_raising_hand raising_hand_man|🙋‍♀️ woman_raising_hand raising_hand_woman|🧏 deaf_person|🧏‍♂️ deaf_man|🧏‍♀️ deaf_woman|🙇 person_bowing bow|🙇‍♂️ man_bowing bowing_man|🙇‍♀️ woman_bowing bowing_woman|🤦 person_facepalming face_palm facepalm|🤦‍♂️ man_facepalming|🤦‍♀️ woman_facepalming|🤷 person_shrugging shrug|🤷‍♂️ man_shrugging|🤷‍♀️ woman_shrugging|🧑‍⚕️ health_worker|👨‍⚕️ man_health_worker|👩‍⚕️ woman_health_worker|🧑‍🎓 student|👨‍🎓 man_student|👩‍🎓 woman_student|🧑‍🏫 teacher|👨‍🏫 man_teacher|👩‍🏫 woman_teacher|🧑‍⚖️ judge|👨‍⚖️ man_judge|👩‍⚖️ woman_judge|🧑‍🌾 farmer|👨‍🌾 man_farmer|👩‍🌾 woman_farmer|🧑‍🍳 cook|👨‍🍳 man_cook|👩‍🍳 woman_cook|🧑‍🔧 mechanic|👨‍🔧 man_mechanic|👩‍🔧 woman_mechanic|🧑‍🏭 factory_worker|👨‍🏭 man_factory_worker|👩‍🏭 woman_factory_worker|🧑‍💼 office_worker|👨‍💼 man_office_worker|👩‍💼 woman_office_worker|🧑‍🔬 scientist|👨‍🔬 man_scientist|👩‍🔬 woman_scientist|🧑‍💻 technologist|👨‍💻 man_technologist|👩‍💻 woman_technologist|🧑‍🎤 singer|👨‍🎤 man_singer|👩‍🎤 woman_singer|🧑‍🎨 artist|👨‍🎨 man_artist|👩‍🎨 woman_artist|🧑‍✈️ pilot|👨‍✈️ man_pilot|👩‍✈️ woman_pilot|🧑‍🚀 astronaut|👨‍🚀 man_astronaut|👩‍🚀 woman_astronaut|🧑‍🚒 firefighter|👨‍🚒 man_firefighter|👩‍🚒 woman_firefighter|👮 police_officer cop|👮‍♂️ man_police_officer policeman|👮‍♀️ woman_police_officer policewoman|🕵️ detective spy sleuth_or_spy|🕵️‍♂️ man_detective male_detective|🕵️‍♀️ woman_detective female_detective|💂 guard guardsman|💂‍♂️ man_guard|💂‍♀️ woman_guard guardswoman|🥷 ninja|👷 construction_worker|👷‍♂️ man_construction_worker construction_worker_man|👷‍♀️ woman_construction_worker construction_worker_woman|🫅 person_with_crown royalty|🤴 prince|👸 princess|👳 person_wearing_turban man_with_turban person_with_turban|👳‍♂️ man_wearing_turban|👳‍♀️ woman_wearing_turban woman_with_turban|👲 man_with_chinese_cap man_with_gua_pi_mao person_with_skullcap|🧕 woman_with_headscarf|🤵 person_in_tuxedo|🤵‍♂️ man_in_tuxedo|🤵‍♀️ woman_in_tuxedo|👰 person_with_veil|👰‍♂️ man_with_veil|👰‍♀️ woman_with_veil bride_with_veil|🤰 pregnant_woman expecting_woman|🫃 pregnant_man|🫄 pregnant_person|🤱 breast_feeding|👩‍🍼 woman_feeding_baby|👨‍🍼 man_feeding_baby|🧑‍🍼 person_feeding_baby|👼 angel baby_angel|🎅 santa santa_claus|🤶 mrs_claus mother_christmas|🧑‍🎄 mx_claus|🦸 superhero|🦸‍♂️ man_superhero superhero_man|🦸‍♀️ woman_superhero superhero_woman|🦹 supervillain|🦹‍♂️ man_supervillain supervillain_man|🦹‍♀️ woman_supervillain supervillain_woman|🧙 mage|🧙‍♂️ man_mage mage_man|🧙‍♀️ woman_mage mage_woman|🧚 fairy|🧚‍♂️ man_fairy fairy_man|🧚‍♀️ woman_fairy fairy_woman|🧛 vampire|🧛‍♂️ man_vampire vampire_man|🧛‍♀️ woman_vampire vampire_woman|🧜 merperson|🧜‍♂️ merman|🧜‍♀️ mermaid|🧝 elf|🧝‍♂️ man_elf elf_man|🧝‍♀️ woman_elf elf_woman|🧞 genie|🧞‍♂️ man_genie genie_man|🧞‍♀️ woman_genie genie_woman|🧟 zombie|🧟‍♂️ man_zombie zombie_man|🧟‍♀️ woman_zombie zombie_woman|🧌 troll|🫈 hairy_creature|💆 person_getting_massage massage|💆‍♂️ man_getting_face_massage massage_man man_getting_massage|💆‍♀️ woman_getting_face_massage massage_woman woman_getting_massage|💇 person_getting_haircut haircut|💇‍♂️ man_getting_haircut haircut_man|💇‍♀️ woman_getting_haircut haircut_woman|🚶 person_walking walking|🚶‍♂️ man_walking walking_man|🚶‍♀️ woman_walking walking_woman|🚶‍➡️ person_walking_facing_right person_walking_right|🚶‍♀️‍➡️ woman_walking_facing_right woman_walking_right|🚶‍♂️‍➡️ man_walking_facing_right man_walking_right|🧍 person_standing standing_person standing|🧍‍♂️ man_standing standing_man|🧍‍♀️ woman_standing standing_woman|🧎 person_kneeling kneeling_person kneeling|🧎‍♂️ man_kneeling kneeling_man|🧎‍♀️ woman_kneeling kneeling_woman|🧎‍➡️ person_kneeling_facing_right person_kneeling_right|🧎‍♀️‍➡️ woman_kneeling_facing_right woman_kneeling_right|🧎‍♂️‍➡️ man_kneeling_facing_right man_kneeling_right|🧑‍🦯 person_with_probing_cane person_with_white_cane|🧑‍🦯‍➡️ person_with_white_cane_facing_right person_with_white_cane_right|👨‍🦯 man_with_probing_cane man_with_white_cane|👨‍🦯‍➡️ man_with_white_cane_facing_right man_with_white_cane_right|👩‍🦯 woman_with_probing_cane woman_with_white_cane|👩‍🦯‍➡️ woman_with_white_cane_facing_right woman_with_white_cane_right|🧑‍🦼 person_in_motorized_wheelchair|👨‍🦼 man_in_motorized_wheelchair|👨‍🦼‍➡️ man_in_motorized_wheelchair_facing_right man_in_motorized_wheelchair_right|👩‍🦼 woman_in_motorized_wheelchair|🧑‍🦽 person_in_manual_wheelchair|🧑‍🦽‍➡️ person_in_manual_wheelchair_facing_right person_in_manual_wheelchair_right|👨‍🦽 man_in_manual_wheelchair|👨‍🦽‍➡️ man_in_manual_wheelchair_facing_right man_in_manual_wheelchair_right|👩‍🦽 woman_in_manual_wheelchair|👩‍🦽‍➡️ woman_in_manual_wheelchair_facing_right woman_in_manual_wheelchair_right|🏃 person_running runner running|🏃‍♂️ man_running running_man|🏃‍♀️ woman_running running_woman|🏃‍➡️ person_running_facing_right person_running_right|🏃‍♀️‍➡️ woman_running_facing_right woman_running_right|🏃‍♂️‍➡️ man_running_facing_right man_running_right|🧑‍🩰 ballet_dancer|💃 dancer woman_dancing|🕺 man_dancing male_dancer|🕴️ levitate man_in_business_suit_levitating business_suit_levitating levitating person_in_suit_levitating|👯 people_with_bunny_ears_partying dancers|👯‍♂️ men_with_bunny_ears_partying dancing_men|👯‍♀️ women_with_bunny_ears_partying dancing_women|🧖 person_in_steamy_room sauna_person|🧖‍♂️ man_in_steamy_room sauna_man|🧖‍♀️ woman_in_steamy_room sauna_woman|🧗 person_climbing climbing|🧗‍♂️ man_climbing climbing_man|🧗‍♀️ woman_climbing climbing_woman|🤺 person_fencing fencer fencing|🏇 horse_racing|⛷️ skier person_skiing skiing|🏂 snowboarder person_snowboarding snowboarding|🏌️ person_golfing golfer golfing|🏌️‍♂️ man_golfing golfing_man|🏌️‍♀️ woman_golfing golfing_woman|🏄 person_surfing surfer surfing|🏄‍♂️ man_surfing surfing_man|🏄‍♀️ woman_surfing surfing_woman|🚣 person_rowing_boat rowboat|🚣‍♂️ man_rowing_boat rowing_man|🚣‍♀️ woman_rowing_boat rowing_woman|🏊 person_swimming swimmer swimming|🏊‍♂️ man_swimming swimming_man|🏊‍♀️ woman_swimming swimming_woman|⛹️ person_bouncing_ball basketball_player person_with_ball bouncing_ball_person|⛹️‍♂️ man_bouncing_ball basketball_man bouncing_ball_man|⛹️‍♀️ woman_bouncing_ball basketball_woman bouncing_ball_woman|🏋️ person_lifting_weights lifter weight_lifter weight_lifting|🏋️‍♂️ man_lifting_weights weight_lifting_man|🏋️‍♀️ woman_lifting_weights weight_lifting_woman|🚴 person_biking bicyclist biking|🚴‍♂️ man_biking biking_man|🚴‍♀️ woman_biking biking_woman|🚵 person_mountain_biking mountain_bicyclist mountain_biking|🚵‍♂️ man_mountain_biking mountain_biking_man|🚵‍♀️ woman_mountain_biking mountain_biking_woman|🤸 person_doing_cartwheel cartwheel cartwheeling person_cartwheel|🤸‍♂️ man_cartwheeling|🤸‍♀️ woman_cartwheeling|🤼 people_wrestling wrestlers wrestling|🤼‍♂️ men_wrestling|🤼‍♀️ women_wrestling|🤽 person_playing_water_polo water_polo|🤽‍♂️ man_playing_water_polo|🤽‍♀️ woman_playing_water_polo|🤾 person_playing_handball handball handball_person|🤾‍♂️ man_playing_handball|🤾‍♀️ woman_playing_handball|🤹 person_juggling juggling juggler juggling_person|🤹‍♂️ man_juggling|🤹‍♀️ woman_juggling|🧘 person_in_lotus_position lotus_position|🧘‍♂️ man_in_lotus_position lotus_position_man|🧘‍♀️ woman_in_lotus_position lotus_position_woman|🛀 bath person_taking_bath|🛌 sleeping_accommodation person_in_bed sleeping_bed|🧑‍🤝‍🧑 people_holding_hands|👭 two_women_holding_hands|👫 couple|👬 two_men_holding_hands|💏 couplekiss couple_kiss|👩‍❤️‍💋‍👨 kiss_woman_man couplekiss_man_woman kiss_mw kiss_wm|👨‍❤️‍💋‍👨 kiss_mm couplekiss_mm kiss_man_man couplekiss_man_man|👩‍❤️‍💋‍👩 kiss_ww couplekiss_ww couplekiss_woman_woman|💑 couple_with_heart|👩‍❤️‍👨 couple_with_heart_woman_man couple_with_heart_mw couple_with_heart_wm|👨‍❤️‍👨 couple_mm couple_with_heart_mm couple_with_heart_man_man|👩‍❤️‍👩 couple_ww couple_with_heart_ww couple_with_heart_woman_woman|👨‍👩‍👦 family_man_woman_boy family_mwb|👨‍👩‍👧 family_mwg family_man_woman_girl|👨‍👩‍👧‍👦 family_mwgb family_man_woman_girl_boy|👨‍👩‍👦‍👦 family_mwbb family_man_woman_boy_boy|👨‍👩‍👧‍👧 family_mwgg family_man_woman_girl_girl|👨‍👨‍👦 family_mmb family_man_man_boy|👨‍👨‍👧 family_mmg family_man_man_girl|👨‍👨‍👧‍👦 family_mmgb family_man_man_girl_boy|👨‍👨‍👦‍👦 family_mmbb family_man_man_boy_boy|👨‍👨‍👧‍👧 family_mmgg family_man_man_girl_girl|👩‍👩‍👦 family_wwb family_woman_woman_boy|👩‍👩‍👧 family_wwg family_woman_woman_girl|👩‍👩‍👧‍👦 family_wwgb family_woman_woman_girl_boy|👩‍👩‍👦‍👦 family_wwbb family_woman_woman_boy_boy|👩‍👩‍👧‍👧 family_wwgg family_woman_woman_girl_girl|👨‍👦 family_man_boy family_mb|👨‍👦‍👦 family_man_boy_boy family_mbb|👨‍👧 family_man_girl family_mg|👨‍👧‍👦 family_man_girl_boy family_mgb|👨‍👧‍👧 family_man_girl_girl family_mgg|👩‍👦 family_woman_boy family_wb|👩‍👦‍👦 family_woman_boy_boy family_wbb|👩‍👧 family_woman_girl family_wg|👩‍👧‍👦 family_woman_girl_boy family_wgb|👩‍👧‍👧 family_woman_girl_girl family_wgg|🗣️ speaking_head speaking_head_in_silhouette|👤 bust_in_silhouette|👥 busts_in_silhouette|🫂 people_hugging|👪 family|🧑‍🧑‍🧒 family_adult_adult_child family_aac|🧑‍🧑‍🧒‍🧒 family_adult_adult_child_child family_aacc|🧑‍🧒 family_adult_child family_aa family_ac|🧑‍🧒‍🧒 family_adult_child_child family_acc|👣 footprints|🫆 fingerprint|🏻 tone1 tone_light|🏼 tone2 tone_medium_light|🏽 tone3 tone_medium|🏾 tone4 tone_medium_dark|🏿 tone5 tone_dark|🦰 red_haired red_hair|🦱 curly_haired curly_hair|🦳 white_haired white_hair|🦲 bald no_hair|🐵 monkey_face|🐒 monkey|🦍 gorilla|🦧 orangutan|🐶 dog dog_face|🐕 dog2|🦮 guide_dog|🐕‍🦺 service_dog|🐩 poodle|🐺 wolf wolf_face|🦊 fox fox_face|🦝 raccoon|🐱 cat cat_face|🐈 cat2|🐈‍⬛ black_cat|🦁 lion_face lion|🐯 tiger tiger_face|🐅 tiger2|🐆 leopard|🐴 horse horse_face|🫎 moose|🫏 donkey|🐎 racehorse|🦄 unicorn unicorn_face|🦓 zebra|🦌 deer|🦬 bison|🐮 cow cow_face|🐂 ox|🐃 water_buffalo|🐄 cow2|🐷 pig pig_face|🐖 pig2|🐗 boar|🐽 pig_nose|🐏 ram|🐑 sheep ewe|🐐 goat|🐪 dromedary_camel|🐫 camel|🦙 llama|🦒 giraffe|🐘 elephant|🦣 mammoth|🦏 rhino rhinoceros|🦛 hippopotamus hippo|🐭 mouse mouse_face|🐁 mouse2|🐀 rat|🐹 hamster hamster_face|🐰 rabbit rabbit_face|🐇 rabbit2|🐿️ chipmunk|🦫 beaver|🦔 hedgehog|🦇 bat|🐻 bear bear_face|🐻‍❄️ polar_bear polar_bear_face|🐨 koala koala_face|🐼 panda_face panda|🦥 sloth|🦦 otter|🦨 skunk|🦘 kangaroo|🦡 badger|🐾 feet paw_prints|🦃 turkey|🐔 chicken chicken_face|🐓 rooster|🐣 hatching_chick|🐤 baby_chick|🐥 hatched_chick|🐦 bird bird_face|🐧 penguin penguin_face|🕊️ dove dove_of_peace|🦅 eagle|🦆 duck|🦢 swan|🦉 owl|🦤 dodo|🪶 feather|🦩 flamingo|🦚 peacock|🦜 parrot|🪽 wing|🐦‍⬛ black_bird|🪿 goose|🐦‍🔥 phoenix|🐸 frog frog_face|🐊 crocodile|🐢 turtle|🦎 lizard|🐍 snake|🐲 dragon_face|🐉 dragon|🦕 sauropod|🦖 t_rex t-rex trex|🐳 whale spouting_whale|🐋 whale2|🐬 dolphin flipper|🫍 orca|🦭 seal|🐟 fish|🐠 tropical_fish|🐡 blowfish|🦈 shark|🐙 octopus|🐚 shell spiral_shell|🪸 coral|🪼 jellyfish|🦀 crab|🦞 lobster|🦐 shrimp|🦑 squid|🦪 oyster|🐌 snail|🦋 butterfly|🐛 bug|🐜 ant|🐝 bee honeybee|🪲 beetle|🐞 lady_beetle|🦗 cricket|🪳 cockroach|🕷️ spider|🕸️ spider_web|🦂 scorpion|🦟 mosquito|🪰 fly|🪱 worm|🦠 microbe|💐 bouquet|🌸 cherry_blossom|💮 white_flower|🪷 lotus|🏵️ rosette|🌹 rose|🥀 wilted_rose wilted_flower|🌺 hibiscus|🌻 sunflower|🌼 blossom|🌷 tulip|🪻 hyacinth|🌱 seedling|🪴 potted_plant|🌲 evergreen_tree|🌳 deciduous_tree|🌴 palm_tree|🌵 cactus|🌾 ear_of_rice sheaf_of_rice|🌿 herb|☘️ shamrock|🍀 four_leaf_clover|🍁 maple_leaf|🍂 fallen_leaf|🍃 leaves|🪹 empty_nest nest|🪺 nest_with_eggs|🍄 mushroom|🪾 leafless_tree|🍇 grapes|🍈 melon|🍉 watermelon|🍊 tangerine mandarin orange|🍋 lemon|🍋‍🟩 lime|🍌 banana|🍍 pineapple|🥭 mango|🍎 apple red_apple|🍏 green_apple|🍐 pear|🍑 peach|🍒 cherries|🍓 strawberry|🫐 blueberries|🥝 kiwi kiwifruit kiwi_fruit|🍅 tomato|🫒 olive|🥥 coconut|🥑 avocado|🍆 eggplant|🥔 potato|🥕 carrot|🌽 corn ear_of_corn|🌶️ hot_pepper|🫑 bell_pepper|🥒 cucumber|🥬 leafy_green|🥦 broccoli|🧄 garlic|🧅 onion|🥜 peanuts shelled_peanut|🫘 beans|🌰 chestnut|🫚 ginger_root ginger|🫛 pea_pod pea|🍄‍🟫 brown_mushroom|🫜 root_vegetable|🍞 bread|🥐 croissant|🥖 french_bread baguette_bread|🫓 flatbread|🥨 pretzel|🥯 bagel|🥞 pancakes|🧇 waffle|🧀 cheese cheese_wedge|🍖 meat_on_bone|🍗 poultry_leg|🥩 cut_of_meat|🥓 bacon|🍔 hamburger|🍟 fries french_fries|🍕 pizza|🌭 hotdog hot_dog|🥪 sandwich|🌮 taco|🌯 burrito|🫔 tamale|🥙 stuffed_flatbread stuffed_pita|🧆 falafel|🥚 egg|🍳 cooking fried_egg|🥘 shallow_pan_of_food paella|🍲 stew pot_of_food|🫕 fondue|🥣 bowl_with_spoon|🥗 salad green_salad|🍿 popcorn|🧈 butter|🧂 salt|🥫 canned_food|🍱 bento bento_box|🍘 rice_cracker|🍙 rice_ball|🍚 rice cooked_rice|🍛 curry curry_rice|🍜 ramen steaming_bowl|🍝 spaghetti|🍠 sweet_potato|🍢 oden|🍣 sushi|🍤 fried_shrimp|🍥 fish_cake|🥮 moon_cake|🍡 dango|🥟 dumpling|🥠 fortune_cookie|🥡 takeout_box|🍦 icecream soft_serve|🍧 shaved_ice|🍨 ice_cream|🍩 doughnut|🍪 cookie|🎂 birthday birthday_cake|🍰 cake shortcake|🧁 cupcake|🥧 pie|🍫 chocolate_bar|🍬 candy|🍭 lollipop|🍮 custard pudding flan|🍯 honey_pot|🍼 baby_bottle|🥛 milk glass_of_milk milk_glass|☕ coffee hot_beverage|🫖 teapot|🍵 tea|🍶 sake|🍾 champagne bottle_with_popping_cork|🍷 wine_glass|🍸 cocktail|🍹 tropical_drink|🍺 beer beer_mug|🍻 beers|🥂 champagne_glass clinking_glass clinking_glasses|🥃 tumbler_glass whisky|🫗 pouring_liquid pour|🥤 cup_with_straw|🧋 bubble_tea boba_drink|🧃 beverage_box juice_box|🧉 mate|🧊 ice_cube ice|🥢 chopsticks|🍽️ fork_knife_plate fork_and_knife_with_plate plate_with_cutlery|🍴 fork_and_knife|🥄 spoon|🔪 knife kitchen_knife hocho|🫙 jar|🏺 amphora|🌍 earth_africa earth_europe|🌎 earth_americas|🌏 earth_asia|🌐 globe_with_meridians|🗺️ map world_map|🗾 japan map_of_japan japan_map|🧭 compass|🏔️ mountain_snow snow_capped_mountain|⛰️ mountain|🛘 landslide|🌋 volcano|🗻 mount_fuji|🏕️ camping|🏖️ beach beach_with_umbrella|🏜️ desert|🏝️ island desert_island|🏞️ park national_park|🏟️ stadium|🏛️ classical_building|🏗️ construction_site building_construction|🧱 bricks brick|🪨 rock|🪵 wood|🛖 hut|🏘️ homes house_buildings houses|🏚️ house_abandoned derelict_house_building derelict_house|🏠 house|🏡 house_with_garden|🏢 office|🏣 post_office|🏤 european_post_office|🏥 hospital|🏦 bank|🏨 hotel|🏩 love_hotel|🏪 convenience_store|🏫 school|🏬 department_store|🏭 factory|🏯 japanese_castle|🏰 european_castle castle|💒 wedding|🗼 tokyo_tower|🗽 statue_of_liberty|⛪ church|🕌 mosque|🛕 hindu_temple|🕍 synagogue|⛩️ shinto_shrine|🕋 kaaba|⛲ fountain|⛺ tent|🌁 foggy|🌃 night_with_stars|🏙️ cityscape|🌄 sunrise_over_mountains|🌅 sunrise|🌆 city_dusk|🌇 city_sunset city_sunrise sunset|🌉 bridge_at_night|♨️ hotsprings hot_springs|🎠 carousel_horse|🛝 playground_slide slide|🎡 ferris_wheel|🎢 roller_coaster|💈 barber barber_pole|🎪 circus_tent|🚂 steam_locomotive locomotive|🚃 railway_car|🚄 bullettrain_side|🚅 bullettrain_front bullet_train|🚆 train2|🚇 metro|🚈 light_rail|🚉 station|🚊 tram|🚝 monorail|🚞 mountain_railway|🚋 train tram_car|🚌 bus|🚍 oncoming_bus|🚎 trolleybus|🚐 minibus|🚑 ambulance|🚒 fire_engine|🚓 police_car|🚔 oncoming_police_car|🚕 taxi|🚖 oncoming_taxi|🚗 red_car automobile car|🚘 oncoming_automobile|🚙 blue_car suv|🛻 pickup_truck|🚚 truck delivery_truck|🚛 articulated_lorry|🚜 tractor|🏎️ race_car racing_car|🏍️ motorcycle racing_motorcycle|🛵 motor_scooter motorbike|🦽 manual_wheelchair|🦼 motorized_wheelchair|🛺 auto_rickshaw|🚲 bike bicycle|🛴 scooter kick_scooter|🛹 skateboard|🛼 roller_skate|🚏 busstop bus_stop|🛣️ motorway|🛤️ railway_track railroad_track|🛢️ oil oil_drum|⛽ fuelpump fuel_pump|🛞 wheel|🚨 rotating_light|🚥 traffic_light|🚦 vertical_traffic_light|🛑 octagonal_sign stop_sign|🚧 construction|⚓ anchor|🛟 ring_buoy lifebuoy|⛵ sailboat boat|🛶 canoe kayak|🚤 speedboat|🛳️ cruise_ship passenger_ship|⛴️ ferry|🛥️ motorboat motor_boat|🚢 ship|✈️ airplane|🛩️ airplane_small small_airplane|🛫 airplane_departure flight_departure|🛬 airplane_arriving flight_arrival|🪂 parachute|💺 seat|🚁 helicopter|🚟 suspension_railway|🚠 mountain_cableway|🚡 aerial_tramway|🛰️ satellite_orbital artificial_satellite|🚀 rocket|🛸 flying_saucer|🛎️ bellhop bellhop_bell|🧳 luggage|⌛ hourglass|⏳ hourglass_flowing_sand|⌚ watch|⏰ alarm_clock|⏱️ stopwatch|⏲️ timer timer_clock|🕰️ clock mantlepiece_clock mantelpiece_clock|🕛 clock12 twelve_oclock|🕧 clock1230 twelve_thirty|🕐 clock1 one_oclock|🕜 clock130 one_thirty|🕑 clock2 two_oclock|🕝 clock230 two_thirty|🕒 clock3 three_oclock|🕞 clock330 three_thirty|🕓 clock4 four_oclock|🕟 clock430 four_thirty|🕔 clock5 five_oclock|🕠 clock530 five_thirty|🕕 clock6 six_oclock|🕡 clock630 six_thirty|🕖 clock7 seven_oclock|🕢 clock730 seven_thirty|🕗 clock8 eight_oclock|🕣 clock830 eight_thirty|🕘 clock9 nine_oclock|🕤 clock930 nine_thirty|🕙 clock10 ten_oclock|🕥 clock1030 ten_thirty|🕚 clock11 eleven_oclock|🕦 clock1130 eleven_thirty|🌑 new_moon|🌒 waxing_crescent_moon|🌓 first_quarter_moon|🌔 waxing_gibbous_moon moon|🌕 full_moon|🌖 waning_gibbous_moon|🌗 last_quarter_moon|🌘 waning_crescent_moon|🌙 crescent_moon|🌚 new_moon_with_face new_moon_face|🌛 first_quarter_moon_with_face|🌜 last_quarter_moon_with_face|🌡️ thermometer|☀️ sunny sun|🌝 full_moon_with_face|🌞 sun_with_face|🪐 ringed_planet saturn|⭐ star|🌟 star2 glowing_star|🌠 stars shooting_star|🌌 milky_way|☁️ cloud|⛅ partly_sunny sun_behind_cloud|⛈️ thunder_cloud_rain thunder_cloud_and_rain cloud_with_lightning_and_rain stormy|🌤️ white_sun_small_cloud white_sun_with_small_cloud sun_behind_small_cloud|🌥️ white_sun_cloud white_sun_behind_cloud sun_behind_large_cloud cloudy|🌦️ white_sun_rain_cloud white_sun_behind_cloud_with_rain sun_behind_rain_cloud sun_and_rain|🌧️ cloud_rain cloud_with_rain rainy|🌨️ cloud_snow cloud_with_snow snowy|🌩️ cloud_lightning cloud_with_lightning lightning|🌪️ cloud_tornado cloud_with_tornado tornado|🌫️ fog|🌬️ wind_blowing_face wind_face|🌀 cyclone|🌈 rainbow|🌂 closed_umbrella|☂️ umbrella2 open_umbrella|☔ umbrella umbrella_with_rain|⛱️ beach_umbrella umbrella_on_ground parasol_on_ground|⚡ zap high_voltage|❄️ snowflake|☃️ snowman2 snowman_with_snow|⛄ snowman|☄️ comet|🔥 fire flame|💧 droplet|🌊 ocean water_wave|🎃 jack_o_lantern|🎄 christmas_tree|🎆 fireworks|🎇 sparkler|🧨 firecracker|✨ sparkles|🎈 balloon|🎉 tada party_popper party|🎊 confetti_ball|🎋 tanabata_tree|🎍 bamboo|🎎 dolls|🎏 flags carp_streamer|🎐 wind_chime|🎑 rice_scene moon_ceremony|🧧 red_envelope|🎀 ribbon|🎁 gift wrapped_gift|🎗️ reminder_ribbon|🎟️ tickets admission_tickets|🎫 ticket|🎖️ military_medal medal_military|🏆 trophy|🏅 medal sports_medal medal_sports|🥇 first_place first_place_medal 1st_place_medal 1st|🥈 second_place second_place_medal 2nd_place_medal 2nd|🥉 third_place third_place_medal 3rd_place_medal 3rd|⚽ soccer soccer_ball|⚾ baseball|🥎 softball|🏀 basketball|🏐 volleyball|🏈 football|🏉 rugby_football|🎾 tennis|🥏 flying_disc|🎳 bowling|🏏 cricket_game cricket_bat_ball|🏑 field_hockey|🏒 hockey ice_hockey|🥍 lacrosse|🏓 ping_pong table_tennis|🏸 badminton|🥊 boxing_glove boxing_gloves|🥋 martial_arts_uniform karate_uniform|🥅 goal goal_net|⛳ golf flag_in_hole|⛸️ ice_skate|🎣 fishing_pole_and_fish fishing_pole|🤿 diving_mask|🎽 running_shirt_with_sash running_shirt|🎿 ski skis|🛷 sled|🥌 curling_stone|🎯 dart direct_hit bullseye|🪀 yo_yo|🪁 kite|🔫 gun pistol|🎱 8ball billiards|🔮 crystal_ball|🪄 magic_wand|🎮 video_game controller|🕹️ joystick|🎰 slot_machine|🎲 game_die|🧩 jigsaw puzzle_piece|🧸 teddy_bear|🪅 pinata|🪩 mirror_ball disco disco_ball|🪆 nesting_dolls|♠️ spades spade_suit|♥️ hearts heart_suit|♦️ diamonds diamond_suit|♣️ clubs club_suit|♟️ chess_pawn|🃏 black_joker joker|🀄 mahjong|🎴 flower_playing_cards|🎭 performing_arts|🖼️ frame_photo frame_with_picture framed_picture|🎨 art palette|🧵 thread|🪡 sewing_needle|🧶 yarn|🪢 knot|👓 eyeglasses glasses|🕶️ dark_sunglasses|🥽 goggles|🥼 lab_coat|🦺 safety_vest|👔 necktie|👕 shirt t_shirt tshirt|👖 jeans|🧣 scarf|🧤 gloves|🧥 coat|🧦 socks|👗 dress|👘 kimono|🥻 sari|🩱 one_piece_swimsuit|🩲 briefs swim_brief|🩳 shorts|👙 bikini|👚 womans_clothes|🪭 folding_hand_fan folding_fan|👛 purse|👜 handbag|👝 pouch clutch_bag|🛍️ shopping_bags shopping|🎒 school_satchel backpack|🩴 thong_sandal|👞 mans_shoe shoe|👟 athletic_shoe running_shoe sneaker|🥾 hiking_boot|🥿 womans_flat_shoe flat_shoe|👠 high_heel|👡 sandal womans_sandal|🩰 ballet_shoes|👢 boot womans_boot|🪮 hair_pick|👑 crown|👒 womans_hat|🎩 tophat top_hat|🎓 mortar_board graduation_cap|🧢 billed_cap|🪖 military_helmet|⛑️ helmet_with_cross helmet_with_white_cross rescue_worker_helmet|📿 prayer_beads|💄 lipstick|💍 ring|💎 gem gem_stone|🔇 mute muted_speaker no_sound|🔈 speaker low_volume quiet_sound|🔉 sound medium_volumne|🔊 loud_sound high_volume|📢 loudspeaker|📣 mega megaphone|📯 postal_horn|🔔 bell|🔕 no_bell|🎼 musical_score|🎵 musical_note|🎶 notes musical_notes|🎙️ microphone2 studio_microphone|🎚️ level_slider|🎛️ control_knobs|🎤 microphone|🎧 headphones headphone|📻 radio|🎷 saxophone|🎺 trumpet|🪊 trombone|🪗 accordion|🎸 guitar|🎹 musical_keyboard|🎻 violin|🪕 banjo|🥁 drum drum_with_drumsticks|🪘 long_drum|🪇 maracas|🪈 flute|🪉 harp|📱 mobile_phone iphone android|📲 calling mobile_phone_arrow|☎️ telephone phone|📞 telephone_receiver|📟 pager|📠 fax fax_machine|🔋 battery|🪫 low_battery|🔌 electric_plug|💻 computer laptop|🖥️ desktop desktop_computer|🖨️ printer|⌨️ keyboard|🖱️ mouse_three_button three_button_mouse computer_mouse|🖲️ trackball|💽 minidisc computer_disk|💾 floppy_disk|💿 cd optical_disk|📀 dvd|🧮 abacus|🎥 movie_camera|🎞️ film_frames film_strip|📽️ projector film_projector|🎬 clapper clapper_board|📺 tv television|📷 camera|📸 camera_with_flash camera_flash|📹 video_camera|📼 vhs videocassette|🔍 mag|🔎 mag_right|🕯️ candle|💡 bulb light_bulb|🔦 flashlight|🏮 izakaya_lantern lantern red_paper_lantern|🪔 diya_lamp|📔 notebook_with_decorative_cover|📕 closed_book|📖 book open_book|📗 green_book|📘 blue_book|📙 orange_book|📚 books|📓 notebook|📒 ledger|📃 page_with_curl|📜 scroll|📄 page_facing_up|📰 newspaper|🗞️ newspaper2 rolled_up_newspaper newspaper_roll|📑 bookmark_tabs|🔖 bookmark|🏷️ label|🪙 coin|💰 moneybag money_bag|🪎 treasure_chest|💴 yen yen_banknote|💵 dollar|💶 euro euro_banknote|💷 pound|💸 money_with_wings|💳 credit_card|🧾 receipt|💹 chart|✉️ envelope|📧 e-mail email e_mail|📨 incoming_envelope|📩 envelope_with_arrow|📤 outbox_tray|📥 inbox_tray|📦 package|📫 mailbox|📪 mailbox_closed|📬 mailbox_with_mail|📭 mailbox_with_no_mail|📮 postbox|🗳️ ballot_box ballot_box_with_ballot|✏️ pencil2|✒️ black_nib|🖋️ pen_fountain lower_left_fountain_pen fountain_pen|🖊️ pen_ballpoint lower_left_ballpoint_pen pen|🖌️ paintbrush lower_left_paintbrush|🖍️ crayon lower_left_crayon|📝 pencil memo|💼 briefcase|📁 file_folder|📂 open_file_folder|🗂️ dividers card_index_dividers|📅 date|📆 calendar|🗒️ notepad_spiral spiral_note_pad spiral_notepad|🗓️ calendar_spiral spiral_calendar_pad spiral_calendar|📇 card_index|📈 chart_with_upwards_trend chart_increasing|📉 chart_with_downwards_trend chart_decreasing|📊 bar_chart|📋 clipboard|📌 pushpin|📍 round_pushpin|📎 paperclip|🖇️ paperclips linked_paperclips|📏 straight_ruler|📐 triangular_ruler|✂️ scissors|🗃️ card_box card_file_box|🗄️ file_cabinet|🗑️ wastebasket trashcan|🔒 lock locked|🔓 unlock unlocked|🔏 lock_with_ink_pen locked_with_pen|🔐 closed_lock_with_key locked_with_key|🔑 key|🗝️ key2 old_key|🔨 hammer|🪓 axe|⛏️ pick|⚒️ hammer_pick hammer_and_pick|🛠️ tools hammer_and_wrench|🗡️ dagger dagger_knife|⚔️ crossed_swords|💣 bomb|🪃 boomerang|🏹 bow_and_arrow archery|🛡️ shield|🪚 carpentry_saw|🔧 wrench|🪛 screwdriver|🔩 nut_and_bolt|⚙️ gear|🗜️ compression clamp|⚖️ scales balance_scale|🦯 probing_cane white_cane|🔗 link|⛓️‍💥 broken_chain|⛓️ chains|🪝 hook|🧰 toolbox|🧲 magnet|🪜 ladder|🪏 shovel|⚗️ alembic|🧪 test_tube|🧫 petri_dish|🧬 dna double_helix|🔬 microscope|🔭 telescope|📡 satellite satellite_antenna|💉 syringe|🩸 drop_of_blood|💊 pill|🩹 adhesive_bandage bandaid|🩼 crutch|🩺 stethoscope|🩻 x_ray x-ray xray|🚪 door|🛗 elevator|🪞 mirror|🪟 window|🛏️ bed|🛋️ couch couch_and_lamp|🪑 chair|🚽 toilet|🪠 plunger|🚿 shower|🛁 bathtub|🪤 mouse_trap|🪒 razor|🧴 squeeze_bottle lotion_bottle|🧷 safety_pin|🧹 broom|🧺 basket|🧻 roll_of_paper toilet_paper|🪣 bucket|🧼 soap|🫧 bubbles|🪥 toothbrush|🧽 sponge|🧯 fire_extinguisher|🛒 shopping_cart shopping_trolley|🚬 smoking cigarette|⚰️ coffin|🪦 headstone|⚱️ urn funeral_urn|🧿 nazar_amulet|🪬 hamsa|🗿 moyai moai|🪧 placard|🪪 identification_card id_card|🏧 atm|🚮 put_litter_in_its_place litter_bin|🚰 potable_water|♿ wheelchair handicapped|🚹 mens mens_room|🚺 womens womens_room|🚻 restroom bathroom|🚼 baby_symbol|🚾 wc water_closet|🛂 passport_control|🛃 customs|🛄 baggage_claim|🛅 left_luggage|⚠️ warning|🚸 children_crossing|⛔ no_entry|🚫 no_entry_sign prohibited|🚳 no_bicycles|🚭 no_smoking|🚯 do_not_litter no_littering|🚱 non-potable_water|🚷 no_pedestrians|📵 no_mobile_phones|🔞 underage no_one_under_18|☢️ radioactive radioactive_sign|☣️ biohazard biohazard_sign|⬆️ arrow_up up_arrow|↗️ arrow_upper_right|➡️ arrow_right right_arrow|↘️ arrow_lower_right|⬇️ arrow_down down_arrow|↙️ arrow_lower_left|⬅️ arrow_left left_arrow|↖️ arrow_upper_left up_left_arrow|↕️ arrow_up_down up_down_arrow|↔️ left_right_arrow|↩️ leftwards_arrow_with_hook arrow_left_hook|↪️ arrow_right_hook rightwards_arrow_with_hook|⤴️ arrow_heading_up|⤵️ arrow_heading_down|🔃 arrows_clockwise clockwise|🔄 arrows_counterclockwise counterclockwise|🔙 back back_arrow|🔚 end end_arrow|🔛 on on_arrow|🔜 soon soon_arrow|🔝 top top_arrow|🛐 place_of_worship worship_symbol|⚛️ atom atom_symbol|🕉️ om_symbol|✡️ star_of_david|☸️ wheel_of_dharma|☯️ yin_yang|✝️ cross latin_cross|☦️ orthodox_cross|☪️ star_and_crescent|☮️ peace peace_symbol|🕎 menorah|🔯 six_pointed_star|🪯 khanda|♈ aries|♉ taurus|♊ gemini|♋ cancer|♌ leo|♍ virgo|♎ libra|♏ scorpius scorpio|♐ sagittarius|♑ capricorn|♒ aquarius|♓ pisces|⛎ ophiuchus|🔀 twisted_rightwards_arrows shuffle|🔁 repeat|🔂 repeat_one|▶️ arrow_forward play|⏩ fast_forward|⏭️ track_next next_track next_track_button|⏯️ play_pause play_or_pause_button|◀️ arrow_backward reverse|⏪ rewind fast_reverse|⏮️ track_previous previous_track previous_track_button|🔼 arrow_up_small|⏫ arrow_double_up fast_up|🔽 arrow_down_small down|⏬ arrow_double_down fast_down|⏸️ pause_button double_vertical_bar pause|⏹️ stop_button stop|⏺️ record_button record|⏏️ eject eject_symbol eject_button|🎦 cinema|🔅 low_brightness dim_button|🔆 high_brightness bright_button|📶 signal_strength antenna_bars|🛜 wireless|📳 vibration_mode|📴 mobile_phone_off|♀️ female_sign female|♂️ male_sign male|⚧️ transgender_symbol|✖️ heavy_multiplication_x multiplication multiply|➕ heavy_plus_sign plus|➖ heavy_minus_sign minus|➗ heavy_division_sign divide division|🟰 heavy_equals_sign|♾️ infinity|‼️ bangbang double_exclamation|⁉️ interrobang exclamation_question|❓ question question_mark|❔ grey_question white_question|❕ grey_exclamation white_exclamation|❗ exclamation heavy_exclamation_mark|〰️ wavy_dash|💱 currency_exchange|💲 heavy_dollar_sign|⚕️ medical_symbol medical|♻️ recycle recycling_symbol|⚜️ fleur-de-lis fleur_de_lis|🔱 trident|📛 name_badge|🔰 beginner|⭕ o hollow_red_circle red_o|✅ white_check_mark check_mark_button|☑️ ballot_box_with_check|✔️ heavy_check_mark check_mark|❌ x cross_mark|❎ negative_squared_cross_mark cross_mark_button|➰ curly_loop|➿ loop double_curly_loop|〽️ part_alternation_mark|✳️ eight_spoked_asterisk|✴️ eight_pointed_black_star|❇️ sparkle|©️ copyright|®️ registered|™️ tm trade_mark|🫟 splatter|#️⃣ hash number_sign|*️⃣ asterisk keycap_asterisk|0️⃣ zero|1️⃣ one|2️⃣ two|3️⃣ three|4️⃣ four|5️⃣ five|6️⃣ six|7️⃣ seven|8️⃣ eight|9️⃣ nine|🔟 keycap_ten ten|🔠 capital_abcd|🔡 abcd|🔢 1234 input_numbers|🔣 symbols input_symbols|🔤 abc|🅰️ a a_blood|🆎 ab ab_blood|🅱️ b b_blood|🆑 cl|🆒 cool|🆓 free|ℹ️ information_source information info|🆔 id|Ⓜ️ m circled_m|🆕 new|🆖 ng|🅾️ o2 o_blood|🆗 ok|🅿️ parking|🆘 sos|🆙 up up2|🆚 vs|🈁 koko ja_here|🈂️ sa ja_service_charge|🈷️ u6708 ja_monthly_amount|🈶 u6709 ja_not_free_of_carge|🈯 u6307 ja_reserved|🉐 ideograph_advantage ja_bargain|🈹 u5272 ja_discount|🈚 u7121 ja_free_of_charge|🈲 u7981 ja_prohibited|🉑 accept ja_acceptable|🈸 u7533 ja_application|🈴 u5408 ja_passing_grade|🈳 u7a7a ja_vacancy|㊗️ congratulations ja_congratulations|㊙️ secret ja_secret|🈺 u55b6 ja_open_for_business|🈵 u6e80 ja_no_vacancy|🔴 red_circle|🟠 orange_circle|🟡 yellow_circle|🟢 green_circle|🔵 blue_circle large_blue_circle|🟣 purple_circle|🟤 brown_circle|⚫ black_circle|⚪ white_circle|🟥 red_square|🟧 orange_square|🟨 yellow_square|🟩 green_square|🟦 blue_square|🟪 purple_square|🟫 brown_square|⬛ black_large_square|⬜ white_large_square|◼️ black_medium_square|◻️ white_medium_square|◾ black_medium_small_square|◽ white_medium_small_square|▪️ black_small_square|▫️ white_small_square|🔶 large_orange_diamond|🔷 large_blue_diamond|🔸 small_orange_diamond|🔹 small_blue_diamond|🔺 small_red_triangle|🔻 small_red_triangle_down|💠 diamond_shape_with_a_dot_inside diamond_with_a_dot|🔘 radio_button|🔳 white_square_button|🔲 black_square_button|🏁 checkered_flag|🚩 triangular_flag_on_post triangular_flag|🎌 crossed_flags|🏴 flag_black waving_black_flag black_flag|🏳️ flag_white waving_white_flag white_flag|🏳️‍🌈 rainbow_flag gay_pride_flag|🏳️‍⚧️ transgender_flag|🏴‍☠️ pirate_flag jolly_roger|🇦🇨 flag_ac ac ascension_island|🇦🇩 flag_ad ad andorra|🇦🇪 flag_ae ae united_arab_emirates|🇦🇫 flag_af af afghanistan|🇦🇬 flag_ag ag antigua_barbuda|🇦🇮 flag_ai ai anguilla|🇦🇱 flag_al al albania|🇦🇲 flag_am am armenia|🇦🇴 flag_ao ao angola|🇦🇶 flag_aq aq antarctica|🇦🇷 flag_ar ar argentina|🇦🇸 flag_as as american_samoa|🇦🇹 flag_at at austria|🇦🇺 flag_au au australia|🇦🇼 flag_aw aw aruba|🇦🇽 flag_ax ax aland_islands|🇦🇿 flag_az az azerbaijan|🇧🇦 flag_ba ba bosnia_herzegovina|🇧🇧 flag_bb bb barbados|🇧🇩 flag_bd bd bangladesh|🇧🇪 flag_be be belgium|🇧🇫 flag_bf bf burkina_faso|🇧🇬 flag_bg bg bulgaria|🇧🇭 flag_bh bh bahrain|🇧🇮 flag_bi bi burundi|🇧🇯 flag_bj bj benin|🇧🇱 flag_bl bl st_barthelemy|🇧🇲 flag_bm bm bermuda|🇧🇳 flag_bn bn brunei|🇧🇴 flag_bo bo bolivia|🇧🇶 flag_bq bq caribbean_netherlands|🇧🇷 flag_br br brazil|🇧🇸 flag_bs bs bahamas|🇧🇹 flag_bt bt bhutan|🇧🇻 flag_bv bv bouvet_island|🇧🇼 flag_bw bw botswana|🇧🇾 flag_by by belarus|🇧🇿 flag_bz bz belize|🇨🇦 flag_ca ca canada|🇨🇨 flag_cc cc cocos_islands|🇨🇩 flag_cd congo congo_kinshasa|🇨🇫 flag_cf cf central_african_republic|🇨🇬 flag_cg cg congo_brazzaville|🇨🇭 flag_ch ch switzerland|🇨🇮 flag_ci ci cote_divoire|🇨🇰 flag_ck ck cook_islands|🇨🇱 flag_cl chile|🇨🇲 flag_cm cm cameroon|🇨🇳 flag_cn cn china|🇨🇴 flag_co co colombia|🇨🇵 flag_cp cp clipperton_island|🇨🇶 flag_cq flag_sark sark|🇨🇷 flag_cr cr costa_rica|🇨🇺 flag_cu cu cuba|🇨🇻 flag_cv cv cape_verde|🇨🇼 flag_cw cw curacao|🇨🇽 flag_cx cx christmas_island|🇨🇾 flag_cy cy cyprus|🇨🇿 flag_cz cz czech_republic czechia|🇩🇪 flag_de de germany|🇩🇬 flag_dg dg diego_garcia|🇩🇯 flag_dj dj djibouti|🇩🇰 flag_dk dk denmark|🇩🇲 flag_dm dm dominica|🇩🇴 flag_do do dominican_republic|🇩🇿 flag_dz dz algeria|🇪🇦 flag_ea ea ceuta_melilla|🇪🇨 flag_ec ec ecuador|🇪🇪 flag_ee ee estonia|🇪🇬 flag_eg eg egypt|🇪🇭 flag_eh eh western_sahara|🇪🇷 flag_er er eritrea|🇪🇸 flag_es es spain|🇪🇹 flag_et et ethiopia|🇪🇺 flag_eu eu european_union|🇫🇮 flag_fi fi finland|🇫🇯 flag_fj fj fiji|🇫🇰 flag_fk fk falkland_islands|🇫🇲 flag_fm fm micronesia|🇫🇴 flag_fo fo faroe_islands|🇫🇷 flag_fr fr france|🇬🇦 flag_ga ga gabon|🇬🇧 flag_gb gb uk united_kingdom|🇬🇩 flag_gd gd grenada|🇬🇪 flag_ge ge georgia|🇬🇫 flag_gf gf french_guiana|🇬🇬 flag_gg gg guernsey|🇬🇭 flag_gh gh ghana|🇬🇮 flag_gi gi gibraltar|🇬🇱 flag_gl gl greenland|🇬🇲 flag_gm gm gambia|🇬🇳 flag_gn gn guinea|🇬🇵 flag_gp gp guadeloupe|🇬🇶 flag_gq gq equatorial_guinea|🇬🇷 flag_gr gr greece|🇬🇸 flag_gs gs south_georgia_south_sandwich_islands|🇬🇹 flag_gt gt guatemala|🇬🇺 flag_gu gu guam|🇬🇼 flag_gw gw guinea_bissau|🇬🇾 flag_gy gy guyana|🇭🇰 flag_hk hk hong_kong|🇭🇲 flag_hm hm heard_mcdonald_islands|🇭🇳 flag_hn hn honduras|🇭🇷 flag_hr hr croatia|🇭🇹 flag_ht ht haiti|🇭🇺 flag_hu hu hungary|🇮🇨 flag_ic ic canary_islands|🇮🇩 flag_id indonesia|🇮🇪 flag_ie ie ireland|🇮🇱 flag_il il israel|🇮🇲 flag_im im isle_of_man|🇮🇳 flag_in in india|🇮🇴 flag_io io british_indian_ocean_territory|🇮🇶 flag_iq iq iraq|🇮🇷 flag_ir ir iran|🇮🇸 flag_is is iceland|🇮🇹 flag_it it italy|🇯🇪 flag_je je jersey|🇯🇲 flag_jm jm jamaica|🇯🇴 flag_jo jo jordan|🇯🇵 flag_jp jp|🇰🇪 flag_ke ke kenya|🇰🇬 flag_kg kg kyrgyzstan|🇰🇭 flag_kh kh cambodia|🇰🇮 flag_ki ki kiribati|🇰🇲 flag_km km comoros|🇰🇳 flag_kn kn st_kitts_nevis|🇰🇵 flag_kp kp north_korea|🇰🇷 flag_kr kr south_korea|🇰🇼 flag_kw kw kuwait|🇰🇾 flag_ky ky cayman_islands|🇰🇿 flag_kz kz kazakhstan|🇱🇦 flag_la la laos|🇱🇧 flag_lb lb lebanon|🇱🇨 flag_lc lc st_lucia|🇱🇮 flag_li li liechtenstein|🇱🇰 flag_lk lk sri_lanka|🇱🇷 flag_lr lr liberia|🇱🇸 flag_ls ls lesotho|🇱🇹 flag_lt lt lithuania|🇱🇺 flag_lu lu luxembourg|🇱🇻 flag_lv lv latvia|🇱🇾 flag_ly ly libya|🇲🇦 flag_ma ma morocco|🇲🇨 flag_mc mc monaco|🇲🇩 flag_md md moldova|🇲🇪 flag_me me montenegro|🇲🇫 flag_mf mf st_martin|🇲🇬 flag_mg mg madagascar|🇲🇭 flag_mh mh marshall_islands|🇲🇰 flag_mk mk macedonia|🇲🇱 flag_ml ml mali|🇲🇲 flag_mm mm myanmar burma|🇲🇳 flag_mn mn mongolia|🇲🇴 flag_mo mo macau macao|🇲🇵 flag_mp mp northern_mariana_islands|🇲🇶 flag_mq mq martinique|🇲🇷 flag_mr mr mauritania|🇲🇸 flag_ms ms montserrat|🇲🇹 flag_mt mt malta|🇲🇺 flag_mu mu mauritius|🇲🇻 flag_mv mv maldives|🇲🇼 flag_mw mw malawi|🇲🇽 flag_mx mx mexico|🇲🇾 flag_my my malaysia|🇲🇿 flag_mz mz mozambique|🇳🇦 flag_na na namibia|🇳🇨 flag_nc nc new_caledonia|🇳🇪 flag_ne ne niger|🇳🇫 flag_nf nf norfolk_island|🇳🇬 flag_ng nigeria|🇳🇮 flag_ni ni nicaragua|🇳🇱 flag_nl nl netherlands|🇳🇴 flag_no no norway|🇳🇵 flag_np np nepal|🇳🇷 flag_nr nr nauru|🇳🇺 flag_nu nu niue|🇳🇿 flag_nz nz new_zealand|🇴🇲 flag_om om oman|🇵🇦 flag_pa pa panama|🇵🇪 flag_pe pe peru|🇵🇫 flag_pf pf french_polynesia|🇵🇬 flag_pg pg papua_new_guinea|🇵🇭 flag_ph ph philippines|🇵🇰 flag_pk pk pakistan|🇵🇱 flag_pl pl poland|🇵🇲 flag_pm pm st_pierre_miquelon|🇵🇳 flag_pn pn pitcairn_islands|🇵🇷 flag_pr pr puerto_rico|🇵🇸 flag_ps ps palestinian_territories|🇵🇹 flag_pt pt portugal|🇵🇼 flag_pw pw palau|🇵🇾 flag_py py paraguay|🇶🇦 flag_qa qa qatar|🇷🇪 flag_re re reunion|🇷🇴 flag_ro ro romania|🇷🇸 flag_rs rs serbia|🇷🇺 flag_ru ru russia|🇷🇼 flag_rw rw rwanda|🇸🇦 flag_sa saudiarabia saudi saudi_arabia|🇸🇧 flag_sb sb solomon_islands|🇸🇨 flag_sc sc seychelles|🇸🇩 flag_sd sd sudan|🇸🇪 flag_se se sweden|🇸🇬 flag_sg sg singapore|🇸🇭 flag_sh sh st_helena|🇸🇮 flag_si si slovenia|🇸🇯 flag_sj sj svalbard_jan_mayen|🇸🇰 flag_sk sk slovakia|🇸🇱 flag_sl sl sierra_leone|🇸🇲 flag_sm sm san_marino|🇸🇳 flag_sn sn senegal|🇸🇴 flag_so so somalia|🇸🇷 flag_sr sr suriname|🇸🇸 flag_ss ss south_sudan|🇸🇹 flag_st st sao_tome_principe|🇸🇻 flag_sv sv el_salvador|🇸🇽 flag_sx sx sint_maarten|🇸🇾 flag_sy sy syria|🇸🇿 flag_sz sz swaziland eswatini|🇹🇦 flag_ta ta tristan_da_cunha|🇹🇨 flag_tc tc turks_caicos_islands|🇹🇩 flag_td td chad|🇹🇫 flag_tf tf french_southern_territories|🇹🇬 flag_tg tg togo|🇹🇭 flag_th th thailand|🇹🇯 flag_tj tj tajikistan|🇹🇰 flag_tk tk tokelau|🇹🇱 flag_tl tl timor_leste|🇹🇲 flag_tm turkmenistan|🇹🇳 flag_tn tn tunisia|🇹🇴 flag_to to tonga|🇹🇷 flag_tr tr turkey_tr|🇹🇹 flag_tt tt trinidad_tobago|🇹🇻 flag_tv tuvalu|🇹🇼 flag_tw tw taiwan|🇹🇿 flag_tz tz tanzania|🇺🇦 flag_ua ua ukraine|🇺🇬 flag_ug ug uganda|🇺🇲 flag_um um us_outlying_islands|🇺🇳 united_nations flag_un un|🇺🇸 flag_us us united_states usa|🇺🇾 flag_uy uy uruguay|🇺🇿 flag_uz uz uzbekistan|🇻🇦 flag_va va vatican_city|🇻🇨 flag_vc vc st_vincent_grenadines|🇻🇪 flag_ve ve venezuela|🇻🇬 flag_vg vg british_virgin_islands|🇻🇮 flag_vi vi us_virgin_islands|🇻🇳 flag_vn vn vietnam|🇻🇺 flag_vu vu vanuatu|🇼🇫 flag_wf wf wallis_futuna|🇼🇸 flag_ws ws samoa|🇽🇰 flag_xk xk kosovo|🇾🇪 flag_ye ye yemen|🇾🇹 flag_yt yt mayotte|🇿🇦 flag_za za south_africa|🇿🇲 flag_zm zm zambia|🇿🇼 flag_zw zw zimbabwe|🏴󠁧󠁢󠁥󠁮󠁧󠁿 england flag_gbeng|🏴󠁧󠁢󠁳󠁣󠁴󠁿 scotland flag_gbsct|🏴󠁧󠁢󠁷󠁬󠁳󠁿 wales flag_gbwls|🫫 cracking_face|🫹 leftwards_thumb|🫺 rightwards_thumb|🧑‍🦼‍➡️ person_in_motorized_wheelchair_right|👩‍🦼‍➡️ woman_in_motorized_wheelchair_right|🫌 monarch_butterfly|🫝 pickle|🛙 lighthouse|🪋 meteor|🪌 eraser|🪍 net_with_handle';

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
