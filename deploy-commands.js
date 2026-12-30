const fs = require('fs');
const path = require('path');
const { REST, Routes } = require('discord.js');
require('dotenv').config();

const token = process.env.TOKEN;
const clientId = process.env.CLIENT_ID;
const guildId = process.env.GUILD_ID; // Opsiyonel: verilirse guild komutlarını da temizler/yazar

if (!token || !clientId) {
    console.error('Eksik env: TOKEN ve CLIENT_ID zorunludur.');
    process.exit(1);
}

function collectSlashCommands(dirPath, list = []) {
    if (!fs.existsSync(dirPath)) return list;
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });

    for (const entry of entries) {
        const fullPath = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
            collectSlashCommands(fullPath, list);
            continue;
        }
        if (!entry.isFile() || !entry.name.endsWith('.js')) continue;

        const command = require(fullPath);
        if (command?.data?.toJSON) {
            list.push(command.data.toJSON());
        }
    }
    return list;
}

const commands = collectSlashCommands(path.join(__dirname, 'commands'));
const rest = new REST({ version: '10' }).setToken(token);

(async () => {
    try {
        console.log(`Toplam ${commands.length} slash komutu hazirlandi.`);

        // 1. Mevcut GLOBAL slash komutlarini sil
        console.log('Global slash komutlari siliniyor...');
        await rest.put(Routes.applicationCommands(clientId), { body: [] });

        // 2. Varsa GUILD slash komutlarini sil
        if (guildId) {
            console.log(`Guild (${guildId}) slash komutlari siliniyor...`);
            await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: [] });
        }

        // 3. Yeniden kaydet (GUILD_ID varsa aninda gelir, yoksa global basilir)
        if (guildId) {
            console.log(`Guild (${guildId}) uzerine yeniden kaydediliyor...`);
            const data = await rest.put(
                Routes.applicationGuildCommands(clientId, guildId),
                { body: commands }
            );
            console.log(`Tamam: ${data.length} guild slash komutu kaydedildi.`);
        } else {
            console.log('Global olarak yeniden kaydediliyor...');
            const data = await rest.put(
                Routes.applicationCommands(clientId),
                { body: commands }
            );
            console.log(`Tamam: ${data.length} global slash komutu kaydedildi.`);
        }
    } catch (error) {
        console.error('Slash deploy hatasi:', error);
        process.exit(1);
    }
})();
