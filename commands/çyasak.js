const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { getTimedRoleModel } = require('../models/TimedRole');

const ALLOWED_ROLE_ID = '1238598132745506856';
const ROLE_TO_GIVE = '1248173827196715100';
const LOG_CHANNEL_ID = '1251072813524320330';
const DURATION_MS = 7 * 24 * 60 * 60 * 1000;

const activeTimers = new Map();

function getModel(client) {
    return client.timedRoleModel || getTimedRoleModel(client.afkConn);
}

function timerKey(guildId, userId, roleId) {
    return `${guildId}:${userId}:${roleId}`;
}

async function expireTimedRole(client, entry) {
    const key = timerKey(entry.guildId, entry.userId, entry.roleId);
    const existing = activeTimers.get(key);
    if (existing) {
        clearTimeout(existing);
        activeTimers.delete(key);
    }

    const TimedRole = getModel(client);
    const guild = client.guilds.cache.get(entry.guildId) || await client.guilds.fetch(entry.guildId).catch(() => null);
    const logChannel = guild ? (guild.channels.cache.get(LOG_CHANNEL_ID) || await guild.channels.fetch(LOG_CHANNEL_ID).catch(() => null)) : null;

    if (guild) {
        const member = await guild.members.fetch(entry.userId).catch(() => null);
        const role = guild.roles.cache.get(entry.roleId);

        if (member && member.roles.cache.has(entry.roleId)) {
            await member.roles.remove(entry.roleId).catch((err) => {
                console.error('Çekiliş yasağı rolü alınamadı:', err);
            });

            if (logChannel) {
                const embed = new EmbedBuilder()
                    .setAuthor({ name: client.user.tag, iconURL: client.user.displayAvatarURL() })
                    .setColor('#00FF00')
                    .setTitle('Çekiliş Yasağı Sona Erdi')
                    .setDescription(`${member} kişisinden ${role || `<@&${entry.roleId}>`} rolü süresi dolduğu için alındı.`);
                await logChannel.send({ embeds: [embed] }).catch(() => {});
            }
        }
    }

    await TimedRole.deleteOne({ guildId: entry.guildId, userId: entry.userId, roleId: entry.roleId }).catch(() => {});
}

function scheduleEntry(client, entry) {
    const key = timerKey(entry.guildId, entry.userId, entry.roleId);
    if (activeTimers.has(key)) clearTimeout(activeTimers.get(key));

    const remaining = entry.endTime - Date.now();
    if (remaining <= 0) {
        expireTimedRole(client, entry);
        return;
    }

    // JS setTimeout ~24.8 gün sınırını aşmamak için güvenli dilimleme
    const delay = Math.min(remaining, 2147483647);
    const handle = setTimeout(() => {
        if (Date.now() >= entry.endTime) {
            expireTimedRole(client, entry);
        } else {
            scheduleEntry(client, entry);
        }
    }, delay);

    activeTimers.set(key, handle);
}

module.exports = {
    name: 'çyasak',
    aliases: ['cyasak'],
    description: 'Kullanıcıya 1 haftalık çekiliş yasağı rolü verir (MongoDB kayıtlı).',
    usage: '@kullanıcı',
    data: new SlashCommandBuilder()
        .setName('cekilis-yasak')
        .setDescription('Belirtilen kullanıcıya 1 haftalık çekiliş yasağı rolü verir.')
        .addUserOption((option) =>
            option
                .setName('kullanıcı')
                .setDescription('Rolün verileceği kullanıcı.')
                .setRequired(true)
        ),

    async execute(clientOrMessage, messageOrArgs, maybeArgs) {
        // Hem bot.js(message, args) hem (client, message, args) çağrılarını destekler
        const isClientFirst = Boolean(clientOrMessage?.user);
        const client = isClientFirst ? clientOrMessage : messageOrArgs.client;
        const message = isClientFirst ? messageOrArgs : clientOrMessage;

        const targetMember = message.mentions.members.first();
        if (!targetMember) return message.reply('`Bir kullanıcı etiketlemelisin.`');
        await this.runCommand(client, message, message.member, targetMember);
    },

    async executeSlash(clientOrInteraction, maybeInteraction) {
        const client = maybeInteraction ? clientOrInteraction : clientOrInteraction.client;
        const interaction = maybeInteraction || clientOrInteraction;

        await interaction.deferReply({ ephemeral: true });
        const targetMember = interaction.options.getMember('kullanıcı');
        if (!targetMember) {
            return interaction.editReply({ content: '`Belirtilen kullanıcı bulunamadı.`' });
        }
        await this.runCommand(client, interaction, interaction.member, targetMember);
    },

    async runCommand(client, interactionOrMessage, authorMember, targetMember) {
        const guild = authorMember.guild;
        const logChannel = guild.channels.cache.get(LOG_CHANNEL_ID);

        if (!authorMember || !authorMember.roles.cache.has(ALLOWED_ROLE_ID)) {
            const msg = '`Bu komutu kullanma yetkiniz bulunmamaktadır.`';
            return interactionOrMessage.deferred || interactionOrMessage.replied
                ? interactionOrMessage.editReply({ content: msg })
                : interactionOrMessage.reply(msg);
        }

        const role = guild.roles.cache.get(ROLE_TO_GIVE);
        if (!role) {
            const msg = `\`ID'si ${ROLE_TO_GIVE} olan rol bulunamadı.\``;
            return interactionOrMessage.deferred || interactionOrMessage.replied
                ? interactionOrMessage.editReply({ content: msg })
                : interactionOrMessage.reply(msg);
        }

        await targetMember.roles.add(ROLE_TO_GIVE);

        const endTime = Date.now() + DURATION_MS;
        const TimedRole = getModel(client);

        await TimedRole.findOneAndUpdate(
            { guildId: guild.id, userId: targetMember.id, roleId: ROLE_TO_GIVE },
            { guildId: guild.id, userId: targetMember.id, roleId: ROLE_TO_GIVE, endTime },
            { upsert: true, new: true }
        );

        scheduleEntry(client, { guildId: guild.id, userId: targetMember.id, roleId: ROLE_TO_GIVE, endTime });

        const embed = new EmbedBuilder()
            .setAuthor({ name: authorMember.user.tag, iconURL: authorMember.user.displayAvatarURL() })
            .setColor('#FF0000')
            .setTitle('Çekiliş Yasağı')
            .setDescription(`${targetMember} kişisine **1 haftalık** ${role} rolü verildi.\nBitiş: <t:${Math.floor(endTime / 1000)}:R>`)
            .setFooter({ text: 'MongoDB üzerinde kayıtlıdır; yeniden başlamalarda silinmez.' });

        await interactionOrMessage.channel.send({ embeds: [embed] });
        if (interactionOrMessage.deferred || interactionOrMessage.replied) {
            await interactionOrMessage.deleteReply().catch(() => {});
        }
        if (logChannel) await logChannel.send({ embeds: [embed] }).catch(() => {});
    },

    async startupCheck(client) {
        const TimedRole = getModel(client);
        const records = await TimedRole.find({}).catch((err) => {
            console.error('TimedRole startupCheck hatası:', err);
            return [];
        });

        for (const entry of records) {
            scheduleEntry(client, entry);
        }

        // Her 30 dakikada bir süresi dolmuş ama kaçırılmış kayıtları temizle
        if (!client._timedRoleSweepInterval) {
            client._timedRoleSweepInterval = setInterval(async () => {
                const expired = await TimedRole.find({ endTime: { $lte: Date.now() } }).catch(() => []);
                for (const entry of expired) {
                    await expireTimedRole(client, entry);
                }
            }, 30 * 60 * 1000);
        }
    },
};
