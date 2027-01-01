const { Client, Collection, GatewayIntentBits, ActivityType, Events } = require('discord.js');
const express = require('express');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
require('dotenv').config();

const { getAFKModel } = require('./models/AFK');
const { getTimedRoleModel } = require('./models/TimedRole');
const config = require('./Settings/config.json');
const counting = require('./counting');
const dailyMessage = require('./dailyMessage');
const stayInVoice = require('./stayInVoice');

const MED3_MESSAGE_COMMANDS = new Set(['afk', '3sesgir', '3ping']);

process.on('unhandledRejection', (err) => {
    console.error('Unhandled Rejection:', err?.message || err);
});
process.on('uncaughtException', (err) => {
    console.error('Uncaught Exception:', err?.message || err);
});

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildPresences,
        GatewayIntentBits.GuildMessageReactions,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.DirectMessages,
        GatewayIntentBits.DirectMessageReactions,
    ],
});

client.config = config;

// MongoDB (AFK + TimedRole ortak bağlantı)
const mongoUri = process.env.MONGO_URI || config.MONGO_URI;
const dbAfkName = 'med3';
const afkConn = mongoose.createConnection(mongoUri, { dbName: dbAfkName });
afkConn.on('connected', () => console.log(`MongoDB (${dbAfkName}) baglandi.`));
afkConn.on('error', (err) => console.error(`MongoDB (${dbAfkName}) hatasi:`, err));

client.afkConn = afkConn;
client.afkModel = getAFKModel(afkConn);
client.timedRoleModel = getTimedRoleModel(afkConn);
const AFKModel = client.afkModel;

// Komut koleksiyonları
client.commands = new Collection();
client.slashCommands = new Collection();
client.aliases = new Collection();
client.cooldowns = new Collection();

function loadCommandsRecursive(dirPath) {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
        const fullPath = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
            loadCommandsRecursive(fullPath);
            continue;
        }
        if (!entry.isFile() || !entry.name.endsWith('.js')) continue;

        const command = require(fullPath);
        if (command.data?.name) {
            client.slashCommands.set(command.data.name, command);
        }
        if (command.name) {
            client.commands.set(command.name, command);
            if (Array.isArray(command.aliases)) {
                for (const alias of command.aliases) {
                    if (!client.aliases.has(alias)) {
                        client.aliases.set(alias, command);
                    }
                }
            }
        }
    }
}

loadCommandsRecursive(path.join(__dirname, 'commands'));

// Events
const eventsDir = path.join(__dirname, 'events');
if (fs.existsSync(eventsDir)) {
    const eventFiles = fs.readdirSync(eventsDir).filter(f => f.endsWith('.js'));
    for (const file of eventFiles) {
        const event = require(path.join(eventsDir, file));
        if (!event?.name || !event?.execute) continue;
        if (event.once) {
            client.once(event.name, (...args) => event.execute(...args, config, client));
        } else {
            client.on(event.name, (...args) => event.execute(...args, config, client));
        }
    }
}

// Slash komut yönlendirici
client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    const command = client.slashCommands.get(interaction.commandName) || client.commands.get(interaction.commandName);
    if (!command) return;

    try {
        if (typeof command.executeSlash === 'function') {
            await command.executeSlash(client, interaction);
        } else if (command.execute.length >= 2) {
            // med1 imzası: execute(client, interaction, args)
            await command.execute(client, interaction, []);
        } else {
            // med3 imzası: execute(interaction)
            await command.execute(interaction);
        }
    } catch (error) {
        console.error('Slash komut hatasi:', error);
        const msg = 'Bu komutu calistirirken bir hata olustu!';
        if (interaction.replied || interaction.deferred) {
            await interaction.followUp({ content: msg, ephemeral: true }).catch(() => {});
        } else {
            await interaction.reply({ content: msg, ephemeral: true }).catch(() => {});
        }
    }
});

// Şanslı sayı oyunu durumu
const activeEventChannels = {};
const settings = {};
const userCooldowns = {};

client.on(Events.MessageCreate, async (message) => {
    if (message.author.bot || !message.guild) return;
    const { prefix } = config;
    const userId = message.author.id;
    const guildId = message.guild.id;

    // AFK otomatik çıkış & etiket kontrolü
    const lowerContent = message.content.toLowerCase();
    const isAfkCommand =
        message.content.startsWith(prefix) &&
        ['afk', 'away'].includes(message.content.slice(prefix.length).trim().split(/ +/)[0]?.toLowerCase());

    const existingAFK = await AFKModel.findOne({ userId, guildId }).catch(() => null);
    if (existingAFK && !isAfkCommand) {
        if (message.member) {
            await message.member.setNickname(existingAFK.nickname).catch(() => {});
        }
        await AFKModel.deleteOne({ userId, guildId }).catch(() => {});
        message.reply({
            content: '**Tekrar hos geldiniz!** AFK modundan otomatik olarak cikarildiniz.',
            allowedMentions: { repliedUser: false },
        }).catch(() => {});
    }

    for (const [, mentionedUser] of message.mentions.users) {
        if (mentionedUser.id !== userId && !mentionedUser.bot) {
            const mentionedAFK = await AFKModel.findOne({ userId: mentionedUser.id, guildId }).catch(() => null);
            if (mentionedAFK) {
                message.reply({
                    content: `🚨 **${mentionedAFK.nickname}** su anda AFK ve sebebi: \`${mentionedAFK.reason}\`.`,
                    allowedMentions: { repliedUser: false },
                }).catch(() => {});
            }
        }
    }

    // Sayı sayma oyunu
    if (message.channel.id === counting.countingChannelId) {
        await counting.handleCounting(message);
        return;
    }

    // Şanslı sayı oyunu
    const channelId = message.channel.id;
    if (message.content === '.sayı') {
        const currentTime = Date.now();
        const eventEndTime = currentTime + 3600000;
        const randomNumbers = [Math.floor(Math.random() * 152), Math.floor(Math.random() * 152)];

        settings[channelId] = { luckyNumbers: randomNumbers, startTime: currentTime, eventEndTime };
        activeEventChannels[channelId] = true;

        await message.channel.send(
            `## Merhabalar, OwO MED ailesi <a:owo:1235316485942022185>\n` +
            `Saat <t:${Math.floor(eventEndTime / 1000)}:t> kadar <#1238045899360309289>, <#1277593114269454396>, <#1277593211363262546> ve <#1277593298047078460> kanallarinda sansli sayi oyunu oynuyoruz.\n` +
            `> *Sansli sayilar:* **${randomNumbers.join(', ')}**`
        );

        setTimeout(() => {
            delete settings[channelId];
            delete activeEventChannels[channelId];
        }, 3600000);
    }

    if (lowerContent === 'owo') {
        const channelSettings = settings[channelId];
        if (!channelSettings || !activeEventChannels[channelId]) return;

        const now = Date.now();
        if (userCooldowns[userId] && now - userCooldowns[userId] < 10000) return;
        userCooldowns[userId] = now;

        const randomResponse = Math.floor(Math.random() * 152);
        const isLucky = channelSettings.luckyNumbers.includes(randomResponse);
        const replyMessage = isLucky
            ? `<a:med_dogru:1278584943240544358> **${randomResponse}**`
            : `<a:med_yanlis:1278584865796784170> **${randomResponse}**`;

        if (isLucky) await message.pin().catch(() => {});
        await message.reply(replyMessage);
    }

    // Prefix komutları
    if (!message.content.startsWith(prefix)) return;
    const args = message.content.slice(prefix.length).trim().split(/ +/);
    const commandName = args.shift()?.toLowerCase();
    if (!commandName) return;

    const command = client.commands.get(commandName) || client.aliases.get(commandName);
    if (!command) return;

    try {
        if (MED3_MESSAGE_COMMANDS.has(command.name)) {
            await command.execute(message, args);
        } else {
            await command.execute(client, message, args);
        }
    } catch (error) {
        console.error('Prefix komut hatasi:', error);
        message.reply('Komut calistirilirken bir hata olustu.').catch(() => {});
    }
});

let peakRss = 0;

function setStatus() {
    const statuses = [
        { name: 'OwO MED', state: 'OwO MED', type: ActivityType.Custom },
        { name: 'Mutlu yıllar diler', state: 'Mutlu yıllar diler', type: ActivityType.Custom },
        { name: 'Mutlu yıllar diler', state: 'OwO 💙 MED ile ilgileniyor', type: ActivityType.Custom }
    ];
    let statusIndex = 0;

    // İlk durumu hemen ayarla
    client.user.setPresence({
        status: 'idle',
        activities: [statuses[statusIndex]],
    });

    setInterval(() => {
        statusIndex = (statusIndex + 1) % statuses.length;
        client.user.setPresence({
            status: 'idle',
            activities: [statuses[statusIndex]],
        });
    }, 15000); // Rate limit yememek için 15 saniye
}

client.once(Events.ClientReady, async () => {
    console.log(`Bot hazir: ${client.user.tag}`);
    setStatus();

    await counting.initializeLastNumber(client);
    dailyMessage(client);
    stayInVoice(client);

    const cyasakCmd = client.commands.get('çyasak');
    if (cyasakCmd?.startupCheck) {
        await cyasakCmd.startupCheck(client);
    }

    setInterval(() => {
        const { rss, heapUsed } = process.memoryUsage();
        const rssMb = Math.round(rss / 1024 / 1024);
        const heapMb = Math.round(heapUsed / 1024 / 1024);
        if (rssMb > peakRss) peakRss = rssMb;
        console.log(`[RAM] RSS: ${rssMb} MB (Tepe: ${peakRss} MB) | Heap: ${heapMb} MB`);
    }, 60000);
});

const app = express();
const port = process.env.PORT || 3000;
app.get('/', (_, res) => res.send('Bot calisiyor!'));
app.listen(port, () => console.log(`Web sunucusu ${port} portunda dinlemede.`));

client.login(process.env.TOKEN);
