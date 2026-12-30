const mongoose = require('mongoose');

const timedRoleSchema = new mongoose.Schema({
    userId: { type: String, required: true },
    guildId: { type: String, required: true },
    roleId: { type: String, required: true },
    endTime: { type: Number, required: true }, // epoch ms
    createdAt: { type: Date, default: Date.now },
}, {
    collection: 'timed_roles',
});

timedRoleSchema.index({ guildId: 1, userId: 1, roleId: 1 }, { unique: true });

function getTimedRoleModel(connection) {
    if (!connection) {
        return mongoose.models.TimedRole || mongoose.model('TimedRole', timedRoleSchema);
    }
    return connection.models.TimedRole || connection.model('TimedRole', timedRoleSchema, 'timed_roles');
}

module.exports = {
    timedRoleSchema,
    getTimedRoleModel,
};
