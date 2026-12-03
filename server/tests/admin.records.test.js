const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { MongoMemoryServer } = require('mongodb-memory-server');
const mongoose = require('mongoose');
const { connectDB, disconnectDB } = require('../src/config/db');
const Room = require('../src/models/Room');
const Race = require('../src/models/Race');
const Flag = require('../src/models/Flag');
const AuditLog = require('../src/models/AuditLog');
const { createAdminService } = require('../src/services/admin.service');

let mongoServer;

after(async () => {
  await disconnectDB();
  if (mongoServer) await mongoServer.stop();
});

test('admin room and completed-race views read paginated MongoDB records safely', async () => {
  mongoServer = await MongoMemoryServer.create();
  await connectDB(mongoServer.getUri());

  const room = await Room.create({
    code: 'ADM123',
    hostId: 'owner-admin-test',
    mode: 'private',
    status: 'finished',
    racers: [{ userId: 'racer-a', username: 'Racer A', connected: false }],
  });
  const race = await Race.create({
    roomId: room._id,
    targetText: 'A completed test race.',
    status: 'finished',
    startedAt: new Date(Date.now() - 5000),
    endedAt: new Date(),
    results: [{ userId: 'racer-a', netWpm: 54, grossWpm: 60, accuracy: 98, placement: 1 }],
  });

  const adminService = createAdminService({ Room, Race, AuditLog });
  const rooms = await adminService.listRooms({ search: 'ADM123', status: 'finished' });
  assert.equal(rooms.pagination.total, 1);
  assert.equal(rooms.rooms[0].roomId, String(room._id));
  assert.equal(rooms.rooms[0].racers[0].username, 'Racer A');

  const races = await adminService.listCompletedRaces({ search: String(race._id) });
  assert.equal(races.pagination.total, 1);
  assert.equal(races.races[0].raceId, String(race._id));
  assert.equal(races.races[0].results[0].netWpm, 54);

  await assert.rejects(adminService.listRooms({ status: '$where' }), /Invalid room status filter/);

  const flag = await Flag.create({
    userId: new mongoose.Types.ObjectId(),
    raceId: race._id,
    reason: 'review-test',
  });
  const reviewerId = new mongoose.Types.ObjectId();
  await adminService.reviewFlag({
    flagId: String(flag._id),
    action: 'resolve',
    reviewer: { id: String(reviewerId) },
  });
  const audit = await AuditLog.findOne({ targetType: 'FLAG', targetId: String(flag._id) });
  assert.ok(audit);
  assert.equal(audit.actorId.toString(), reviewerId.toString());
  assert.equal(audit.action, 'ADMIN_FLAG_REVIEWED');
});
