const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');

const CATEGORIES = {
    'Genel & AFK': ['afk', 'ping', 'ses', 'help'],
    'Etiket': ['etkinlik', 'çekiliş', 'market', 'choose', 'roll'],
    'VS & Bilet': ['choosevs', 'rollvs', 'tb', 'yb', 'çb', '100stat'],
    'Etkinlik & Rol': ['bell', 'rulet', 'ticket', 'kilit', 'çyasak'],
};

function findCommand(client, query) {
    if (!query) return null;
    const key = query.toLowerCase();
    return (
        client.commands.get(key) ||
        client.aliases?.get(key) ||
        [...client.commands.values()].find(
            (cmd) =>
                (cmd.data?.name && cmd.data.name.toLowerCase() === key) ||
                (Array.isArray(cmd.aliases) && cmd.aliases.some((a) => a.toLowerCase() === key))
        ) ||
        null
    );
}

function buildOverviewEmbed(client, prefix) {
    const usedNames = new Set();
    const embed = new EmbedBuilder()
        .setTitle('MED Komut Rehberi')
        .setColor('#2B2D31')
        .setDescription(`Prefix: \`${prefix}\` • Detay için \`${prefix}help <komut>\` veya \`/help komut:<ad>\``);

    for (const [category, names] of Object.entries(CATEGORIES)) {
        const items = [];
        for (const name of names) {
            const cmd = client.commands.get(name);
            if (!cmd) continue;
            usedNames.add(cmd.name);
            const slashLabel = cmd.data?.name ? ` / \`/${cmd.data.name}\`` : '';
            items.push(`\`${prefix}${cmd.name}\`${slashLabel}`);
        }
        if (items.length) {
            embed.addFields({ name: category, value: items.join(', '), inline: false });
        }
    }

    // Kategoride olmayan ekstra komutlar varsa otomatik "Diğer" altında listele
    const others = [];
    for (const cmd of client.commands.values()) {
        if (!cmd?.name || usedNames.has(cmd.name)) continue;
        usedNames.add(cmd.name);
        others.push(`\`${prefix}${cmd.name}\``);
    }
    if (others.length) {
        embed.addFields({ name: 'Diğer', value: others.join(', '), inline: false });
    }

    return embed;
}

function buildDetailEmbed(cmd, prefix) {
    const aliases = Array.isArray(cmd.aliases) && cmd.aliases.length ? cmd.aliases.join(', ') : 'Yok';
    const slash = cmd.data?.name ? `/${cmd.data.name}` : 'Yok';
    const usage = cmd.usage ? `${prefix}${cmd.name} ${cmd.usage}` : `${prefix}${cmd.name}`;

    return new EmbedBuilder()
        .setTitle(`Komut: ${cmd.name}`)
        .setColor('#00A884')
        .addFields(
            { name: 'Açıklama', value: cmd.description || cmd.data?.description || 'Açıklama yok.', inline: false },
            { name: 'Prefix Kullanımı', value: `\`${usage}\``, inline: true },
            { name: 'Slash', value: `\`${slash}\``, inline: true },
            { name: 'Takma Adlar', value: `\`${aliases}\``, inline: true },
        );
}

module.exports = {
    name: '3help',
    aliases: ['yardım', 'h'],
    description: 'Tüm komutları kategorili listeler veya tek komutun detayını gösterir.',
    usage: '[komut_adı]',
    data: new SlashCommandBuilder()
        .setName('help')
        .setDescription('Komut listesini veya seçilen komutun detayını gösterir.')
        .addStringOption((option) =>
            option
                .setName('komut')
                .setDescription('Detayını görmek istediğiniz komut adı')
                .setRequired(false)
        ),

    async execute(clientOrMessage, messageOrArgs, maybeArgs) {
        const isClientFirst = Boolean(clientOrMessage?.user);
        const client = isClientFirst ? clientOrMessage : messageOrArgs.client;
        const message = isClientFirst ? messageOrArgs : clientOrMessage;
        const args = isClientFirst ? (maybeArgs || []) : (messageOrArgs || []);

        const prefix = client.config?.prefix || '.';
        const query = args[0];
        const cmd = query ? findCommand(client, query) : null;

        if (query && !cmd) {
            return message.reply(`\`${query}\` adında bir komut bulunamadı.`);
        }

        const embed = cmd ? buildDetailEmbed(cmd, prefix) : buildOverviewEmbed(client, prefix);
        await message.reply({ embeds: [embed], allowedMentions: { repliedUser: false } });
    },

    async executeSlash(clientOrInteraction, maybeInteraction) {
        const client = maybeInteraction ? clientOrInteraction : clientOrInteraction.client;
        const interaction = maybeInteraction || clientOrInteraction;

        const prefix = client.config?.prefix || '.';
        const query = interaction.options.getString('komut');
        const cmd = query ? findCommand(client, query) : null;

        if (query && !cmd) {
            return interaction.reply({ content: `\`${query}\` adında bir komut bulunamadı.`, ephemeral: true });
        }

        const embed = cmd ? buildDetailEmbed(cmd, prefix) : buildOverviewEmbed(client, prefix);
        await interaction.reply({ embeds: [embed], ephemeral: true });
    },
};
