import express from 'express';
import http from 'http';
import path from 'path';
import { Server as SocketIOServer, Socket } from 'socket.io';
import { createServer as createViteServer } from 'vite';

const PORT = Number(process.env.PORT) || 3000;
const ACCESS_CODE = '964';

export interface RoomPlayer {
  token: string;
  socketId: string;
  name: string;
  color: string;
  isHost: boolean;
  isReady: boolean;
  playerIndex: 0 | 1;
  connected: boolean;
}

export interface RoomData {
  id: string;
  createdAt: number;
  lastActivity: number;
  status: 'waiting' | 'in_game' | 'game_over';
  players: RoomPlayer[];
  config: {
    speed: 'normal' | 'fast' | 'turbo';
    timeLimitMinutes: number;
    initialMoney: number;
  };
  gameState?: any;
  messages: Array<{
    id: string;
    senderName: string;
    senderColor: string;
    text: string;
    timestamp: number;
  }>;
}

function generatePlayerToken(): string {
  return `ptok_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());

  const server = http.createServer(app);
  const io = new SocketIOServer(server, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST'],
    },
    pingTimeout: 60000,
    pingInterval: 25000,
  });

  const rooms = new Map<string, RoomData>();
  const waitingDisconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();

  function clearWaitingCleanupTimer(roomId: string, token?: string) {
    if (!token) return;
    const key = `${roomId}:${token}`;
    const existing = waitingDisconnectTimers.get(key);
    if (existing) {
      clearTimeout(existing);
      waitingDisconnectTimers.delete(key);
    }
  }

  // API Routes
  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', activeRooms: rooms.size, version: '2026-12-05-r3' });
  });

  // Verify secret access code (964)
  app.post('/api/verify-code', (req, res) => {
    const { code } = req.body;
    if (String(code).trim() === ACCESS_CODE) {
      res.json({ success: true, message: '인증에 성공하였습니다.' });
    } else {
      res.status(401).json({ success: false, message: '인증 코드가 올바르지 않습니다. (코드는 964입니다)' });
    }
  });

  // Query Room Info
  app.get('/api/rooms/:roomId', (req, res) => {
    const room = rooms.get(req.params.roomId.toUpperCase());
    if (!room) {
      return res.status(404).json({ error: '방을 찾을 수 없습니다.' });
    }
    res.json({
      id: room.id,
      status: room.status,
      playerCount: room.players.length,
      isFull: room.players.length >= 2,
    });
  });

  // Helper to generate clean short room codes
  function generateRoomCode(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return rooms.has(code) ? generateRoomCode() : code;
  }

  // Socket.io connection logic
  io.use((socket, next) => {
    const code = socket.handshake.auth?.code || socket.handshake.query?.code;
    if (code && String(code).trim() !== ACCESS_CODE) {
      return next(new Error('INVALID_ACCESS_CODE'));
    }
    next();
  });

  io.on('connection', (socket: Socket) => {
    let currentRoomId: string | null = null;

    // Verify code via socket
    socket.on('verify_code', (data: { code: string }, callback) => {
      const isValid = String(data?.code).trim() === ACCESS_CODE;
      if (typeof callback === 'function') {
        callback({ success: isValid });
      }
    });

    // Create Room
    socket.on('create_room', (payload: {
      accessCode: string;
      customRoomId?: string;
      playerName: string;
      playerColor: string;
      playerToken?: string;
      config?: {
        speed: 'normal' | 'fast' | 'turbo';
        timeLimitMinutes: number;
        initialMoney: number;
      };
    }, callback) => {
      if (String(payload?.accessCode).trim() !== ACCESS_CODE) {
        if (typeof callback === 'function') {
          callback({ success: false, error: '인증 코드가 일치하지 않습니다.' });
        }
        return;
      }

      const roomId = (payload.customRoomId?.trim() || generateRoomCode()).toUpperCase();

      if (rooms.has(roomId)) {
        if (typeof callback === 'function') {
          callback({ success: false, error: '이미 존재하는 방 번호입니다. 다른 번호를 입력해주세요.' });
        }
        return;
      }

      const hostToken = payload.playerToken || generatePlayerToken();

      const hostPlayer: RoomPlayer = {
        token: hostToken,
        socketId: socket.id,
        name: payload.playerName?.trim() || '방장 플레이어',
        color: payload.playerColor || 'red',
        isHost: true,
        isReady: true,
        playerIndex: 0,
        connected: true,
      };

      const newRoom: RoomData = {
        id: roomId,
        createdAt: Date.now(),
        lastActivity: Date.now(),
        status: 'waiting',
        players: [hostPlayer],
        config: {
          speed: payload.config?.speed || 'normal',
          timeLimitMinutes: payload.config?.timeLimitMinutes ?? 60,
          initialMoney: payload.config?.initialMoney ?? 300,
        },
        messages: [
          {
            id: 'msg_sys_init',
            senderName: '시스템',
            senderColor: 'emerald',
            text: `방이 생성되었습니다! (방 코드: ${roomId}) 친구에게 코드를 공유하세요.`,
            timestamp: Date.now(),
          },
        ],
      };

      rooms.set(roomId, newRoom);
      currentRoomId = roomId;
      socket.join(roomId);
      console.log(`[ROOM] create_room ${roomId} host=${hostPlayer.name} socket=${socket.id}`);

      if (typeof callback === 'function') {
        callback({ success: true, roomId, room: newRoom, myPlayerIndex: 0, playerToken: hostToken });
      }

      io.to(roomId).emit('room_updated', newRoom);
    });

    // Join Room (Supports both fresh join and game reconnection)
    socket.on('join_room', (payload: {
      accessCode: string;
      roomId: string;
      playerName: string;
      playerColor: string;
      playerToken?: string;
    }, callback) => {
      if (String(payload?.accessCode).trim() !== ACCESS_CODE) {
        if (typeof callback === 'function') {
          callback({ success: false, error: '인증 코드가 일치하지 않습니다.' });
        }
        return;
      }

      const targetRoomId = (payload.roomId || '').trim().toUpperCase();
      const room = rooms.get(targetRoomId);

      if (!room) {
        if (typeof callback === 'function') {
          callback({ success: false, error: '존재하지 않는 방입니다. 방 코드를 확인해주세요.' });
        }
        return;
      }

      room.lastActivity = Date.now();

      if (room.status === 'in_game') {
        // Reconnection match logic:
        // 1. Same live socket OR exact playerToken of a disconnected slot
        let existingIdx = room.players.findIndex(p => p.socketId === socket.id);
        if (existingIdx === -1 && payload.playerToken) {
          existingIdx = room.players.findIndex(p => !p.connected && p.token === payload.playerToken);
        }
        // 2. By disconnected playerName match
        if (existingIdx === -1 && payload.playerName?.trim()) {
          existingIdx = room.players.findIndex(
            p => !p.connected && p.name.trim().toLowerCase() === payload.playerName.trim().toLowerCase()
          );
        }
        // 3. Fallback: If any player is currently disconnected, allow claiming their slot
        if (existingIdx === -1) {
          const disconnectedIdx = room.players.findIndex(p => !p.connected);
          if (disconnectedIdx !== -1) {
            existingIdx = disconnectedIdx;
          }
        }

        if (existingIdx !== -1) {
          const targetPlayer = room.players[existingIdx];
          targetPlayer.socketId = socket.id;
          targetPlayer.connected = true;
          if (payload.playerToken) {
            targetPlayer.token = payload.playerToken;
          }
          currentRoomId = targetRoomId;
          socket.join(targetRoomId);

          if (typeof callback === 'function') {
            callback({
              success: true,
              roomId: targetRoomId,
              room,
              myPlayerIndex: existingIdx,
              isReconnecting: true,
              playerToken: targetPlayer.token,
              gameState: room.gameState,
            });
          }

          io.to(targetRoomId).emit('room_updated', room);
          io.to(targetRoomId).emit('player_reconnected', { playerIndex: existingIdx, playerName: targetPlayer.name });

          // Notify opponent to provide freshest state snapshot
          socket.to(targetRoomId).emit('request_state_sync');

          if (room.gameState) {
            socket.emit('game_state_synced', room.gameState);
          }
          return;
        }

        if (typeof callback === 'function') {
          callback({ success: false, error: '해당 방은 이미 게임이 진행 중입니다.' });
        }
        return;
      }

      // If room is in waiting status: only match same socket, or disconnected slot with exact token.
      // NEVER hijack a currently connected player on another socket!
      let existingWaitingIdx = room.players.findIndex(p => p.socketId === socket.id);
      if (existingWaitingIdx === -1 && payload.playerToken) {
        existingWaitingIdx = room.players.findIndex(p => !p.connected && p.token === payload.playerToken);
      }

      if (existingWaitingIdx !== -1) {
        const targetPlayer = room.players[existingWaitingIdx];
        clearWaitingCleanupTimer(targetRoomId, targetPlayer.token);
        targetPlayer.socketId = socket.id;
        targetPlayer.connected = true;
        currentRoomId = targetRoomId;
        socket.join(targetRoomId);

        if (typeof callback === 'function') {
          callback({
            success: true,
            roomId: targetRoomId,
            room,
            myPlayerIndex: targetPlayer.playerIndex,
            playerToken: targetPlayer.token,
          });
        }
        io.to(targetRoomId).emit('room_updated', room);
        return;
      }

      if (room.players.length >= 2) {
        // Only allow taking over a disconnected guest slot (never hijack host slot via join_room)
        const disconnectedGuestIdx = room.players.findIndex(p => !p.connected && !p.isHost);
        if (disconnectedGuestIdx !== -1) {
          const targetPlayer = room.players[disconnectedGuestIdx];
          clearWaitingCleanupTimer(targetRoomId, targetPlayer.token);
          targetPlayer.socketId = socket.id;
          targetPlayer.connected = true;
          targetPlayer.isReady = false;
          targetPlayer.name = payload.playerName?.trim() || targetPlayer.name;
          if (payload.playerToken) {
            targetPlayer.token = payload.playerToken;
          }
          currentRoomId = targetRoomId;
          socket.join(targetRoomId);
          console.log(`[ROOM] join_room takeover guest ${targetRoomId} idx=${targetPlayer.playerIndex} socket=${socket.id}`);

          if (typeof callback === 'function') {
            callback({
              success: true,
              roomId: targetRoomId,
              room,
              myPlayerIndex: targetPlayer.playerIndex,
              playerToken: targetPlayer.token,
            });
          }
          io.to(targetRoomId).emit('room_updated', room);
          return;
        }

        if (typeof callback === 'function') {
          callback({ success: false, error: '해당 방은 2인 정원이 가득 찼습니다.' });
        }
        return;
      }

      // If color already taken, select different default
      let chosenColor = payload.playerColor || 'blue';
      if (room.players.some(p => p.color === chosenColor)) {
        const availableColors = ['blue', 'red', 'yellow', 'white'];
        chosenColor = availableColors.find(c => !room.players.some(p => p.color === c)) || 'blue';
      }

      // Disambiguate guest name if it collides with host name (e.g. both default to '플레이어 1')
      let guestName = payload.playerName?.trim() || '플레이어 2';
      if (room.players.some(p => p.name.trim().toLowerCase() === guestName.toLowerCase())) {
        guestName = guestName === '플레이어 1' ? '플레이어 2' : `${guestName} (2)`;
      }

      const guestToken = payload.playerToken || generatePlayerToken();

      const guestPlayer: RoomPlayer = {
        token: guestToken,
        socketId: socket.id,
        name: guestName,
        color: chosenColor,
        isHost: false,
        isReady: false,
        playerIndex: 1,
        connected: true,
      };

      room.players.push(guestPlayer);
      currentRoomId = targetRoomId;
      socket.join(targetRoomId);
      console.log(`[ROOM] join_room guest ${targetRoomId} idx=1 name=${guestPlayer.name} socket=${socket.id}`);

      room.messages.push({
        id: `msg_join_${Date.now()}`,
        senderName: '시스템',
        senderColor: 'amber',
        text: `🎮 ${guestPlayer.name}님이 방에 입장했습니다!`,
        timestamp: Date.now(),
      });

      if (typeof callback === 'function') {
        callback({ success: true, roomId: targetRoomId, room, myPlayerIndex: 1, playerToken: guestToken });
      }

      io.to(targetRoomId).emit('room_updated', room);
    });

    // Dedicated Reconnect Room Event
    socket.on('reconnect_room', (payload: {
      roomId: string;
      playerToken?: string;
      playerIndex?: number;
      playerName?: string;
    }, callback) => {
      const targetRoomId = (payload?.roomId || '').trim().toUpperCase();
      const room = rooms.get(targetRoomId);

      if (!room) {
        if (typeof callback === 'function') {
          callback({ success: false, error: '방을 찾을 수 없거나 이미 종료되었습니다.' });
        }
        return;
      }

      room.lastActivity = Date.now();

      // Match strictly by same socket, matching playerToken, or explicit disconnected playerIndex
      let matchedIdx = room.players.findIndex(p => p.socketId === socket.id);
      if (matchedIdx === -1 && payload.playerToken) {
        matchedIdx = room.players.findIndex(p => !p.connected && p.token === payload.playerToken);
      }
      if (matchedIdx === -1 && payload.playerToken) {
        matchedIdx = room.players.findIndex(p => p.token === payload.playerToken);
      }
      if (
        matchedIdx === -1 &&
        typeof payload.playerIndex === 'number' &&
        room.players[payload.playerIndex] &&
        !room.players[payload.playerIndex].connected
      ) {
        matchedIdx = payload.playerIndex;
      }
      if (matchedIdx === -1 && typeof payload.playerIndex !== 'number' && payload.playerName?.trim()) {
        matchedIdx = room.players.findIndex(
          p => !p.connected && p.name.trim().toLowerCase() === payload.playerName?.trim().toLowerCase()
        );
      }

      if (matchedIdx === -1) {
        if (typeof callback === 'function') {
          callback({ success: false, error: '재접속할 플레이어 정보를 확인할 수 없습니다.' });
        }
        return;
      }

      const p = room.players[matchedIdx];
      console.log(`[ROOM] reconnect_room ${targetRoomId} idx=${matchedIdx} socket=${socket.id}`);
      clearWaitingCleanupTimer(targetRoomId, p.token);
      p.socketId = socket.id;
      p.connected = true;
      if (payload.playerToken) {
        p.token = payload.playerToken;
      }
      currentRoomId = targetRoomId;
      socket.join(targetRoomId);

      if (typeof callback === 'function') {
        callback({
          success: true,
          roomId: targetRoomId,
          room,
          myPlayerIndex: matchedIdx,
          playerToken: p.token,
          gameState: room.gameState,
          status: room.status,
        });
      }

      io.to(targetRoomId).emit('room_updated', room);

      if (room.status === 'in_game') {
        io.to(targetRoomId).emit('player_reconnected', { playerIndex: matchedIdx, playerName: p.name });
        // Trigger other player to send latest snapshot
        socket.to(targetRoomId).emit('request_state_sync');
        if (room.gameState) {
          socket.emit('game_state_synced', room.gameState);
        }
      }
    });

    // Request State Sync Relay
    socket.on('request_state_sync', (payload: { roomId?: string }) => {
      const rId = (payload?.roomId || currentRoomId)?.toUpperCase();
      if (!rId) return;
      socket.to(rId).emit('request_state_sync');
    });

    // Toggle Ready State (Guest)
    socket.on('toggle_ready', (payload: { roomId: string }, callback) => {
      const room = rooms.get(payload.roomId?.toUpperCase());
      if (!room) return;
      const player = room.players.find(p => p.socketId === socket.id);
      if (player && !player.isHost) {
        player.isReady = !player.isReady;
        io.to(room.id).emit('room_updated', room);
        if (typeof callback === 'function') callback({ success: true, isReady: player.isReady });
      }
    });

    // Update Profile inside Room (Name, Color)
    socket.on('update_profile', (payload: { roomId: string; name: string; color: string }) => {
      const room = rooms.get(payload.roomId?.toUpperCase());
      if (!room || room.status === 'in_game') return;
      const player = room.players.find(p => p.socketId === socket.id);
      if (player) {
        const trimmedName = payload.name?.trim().slice(0, 12);
        if (trimmedName) {
          const collides = room.players.some(
            p => p !== player && p.name.trim().toLowerCase() === trimmedName.toLowerCase()
          );
          player.name = collides
            ? (trimmedName === '플레이어 1' ? '플레이어 2' : `${trimmedName} (2)`)
            : trimmedName;
        }
        if (payload.color) {
          const colorTaken = room.players.some(p => p !== player && p.color === payload.color);
          if (!colorTaken) {
            player.color = payload.color;
          }
        }
        io.to(room.id).emit('room_updated', room);
      }
    });

    // Start Game (Host only)
    socket.on('start_game', (payload: { roomId: string; initialGameState: any }, callback) => {
      const room = rooms.get(payload.roomId?.toUpperCase());
      if (!room) {
        if (typeof callback === 'function') callback({ success: false, error: '방이 없습니다.' });
        return;
      }
      const player = room.players.find(p => p.socketId === socket.id);
      if (!player?.isHost) {
        if (typeof callback === 'function') callback({ success: false, error: '방장만 게임을 시작할 수 있습니다.' });
        return;
      }
      if (room.players.length < 2) {
        if (typeof callback === 'function') callback({ success: false, error: '친구가 입장한 후 시작할 수 있습니다.' });
        return;
      }
      const guest = room.players.find(p => !p.isHost);
      if (!guest || !guest.isReady) {
        if (typeof callback === 'function') callback({ success: false, error: '상대방이 아직 준비를 완료하지 않았습니다.' });
        return;
      }
      if (!guest.connected) {
        if (typeof callback === 'function') callback({ success: false, error: '상대방의 연결이 불안정합니다. 상대가 연결된 후 다시 시도해주세요.' });
        return;
      }

      room.status = 'in_game';
      room.gameState = payload.initialGameState;

      room.messages.push({
        id: `msg_start_${Date.now()}`,
        senderName: '시스템',
        senderColor: 'emerald',
        text: '🎲 게임이 시작되었습니다! 행운을 빕니다.',
        timestamp: Date.now(),
      });

      io.to(room.id).emit('game_started', {
        room,
        initialGameState: payload.initialGameState,
      });

      if (typeof callback === 'function') callback({ success: true });
    });

    // Relay Dice Roll Event
    socket.on('dice_rolled', (payload: {
      roomId: string;
      dice: [number, number];
      isDouble: boolean;
      doubleCount: number;
      playerIndex: number;
    }) => {
      if (!payload.roomId) return;
      const roomId = payload.roomId.toUpperCase();
      socket.to(roomId).emit('dice_rolled', payload);
    });

    // Relay Game Action (Buy, Pay Toll, Takeover, Space Travel, Golden Key, Debt, Island, etc.)
    socket.on('game_action', (payload: {
      roomId: string;
      actionType: string;
      data: any;
    }) => {
      if (!payload.roomId) return;
      const roomId = payload.roomId.toUpperCase();
      socket.to(roomId).emit('game_action', payload);
    });

    // Synchronize Full Game State (Authoritative Snapshot for 100% parity)
    socket.on('sync_game_state', (payload: {
      roomId: string;
      gameState: any;
    }) => {
      if (!payload.roomId) return;
      const roomId = payload.roomId.toUpperCase();
      const room = rooms.get(roomId);
      if (room) {
        room.gameState = payload.gameState;
      }
      socket.to(roomId).emit('game_state_synced', payload.gameState);
    });

    socket.on('board_broadcast', (payload: { roomId: string; msg: any }) => {
      if (!payload.roomId) return;
      const roomId = payload.roomId.toUpperCase();
      const room = rooms.get(roomId);
      if (room && room.gameState) {
        room.gameState.boardBroadcast = payload.msg;
      }
      socket.to(roomId).emit('board_broadcast', payload);
    });

    socket.on('board_broadcast_clear', (payload: { roomId: string }) => {
      if (!payload.roomId) return;
      const roomId = payload.roomId.toUpperCase();
      const room = rooms.get(roomId);
      if (room && room.gameState) {
        room.gameState.boardBroadcast = null;
      }
      socket.to(roomId).emit('board_broadcast_clear');
    });

    socket.on('add_game_log', (payload: { roomId: string; entry: any }) => {
      if (!payload.roomId || !payload.entry) return;
      const roomId = payload.roomId.toUpperCase();
      const room = rooms.get(roomId);
      if (room) {
        room.lastActivity = Date.now();
        if (!room.gameState) room.gameState = {};
        if (!Array.isArray(room.gameState.gameLogs)) room.gameState.gameLogs = [];
        room.gameState.gameLogs.push(payload.entry);
        if (room.gameState.gameLogs.length > 100) room.gameState.gameLogs.shift();
      }
      socket.to(roomId).emit('add_game_log', payload);
    });

    socket.on('floating_effect', (payload: { roomId: string; effect: any }) => {
      if (!payload?.roomId || !payload?.effect) return;
      const roomId = payload.roomId.toUpperCase();
      socket.to(roomId).emit('floating_effect', payload);
    });

    // In-room Chat Message
    socket.on('send_chat', (payload: {
      roomId: string;
      text: string;
      senderName: string;
      senderColor: string;
    }) => {
      if (!payload.roomId || !payload.text?.trim()) return;
      const roomId = payload.roomId.toUpperCase();
      const room = rooms.get(roomId);
      const msg = {
        id: `chat_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        senderName: payload.senderName || '플레이어',
        senderColor: payload.senderColor || 'emerald',
        text: payload.text.trim(),
        timestamp: Date.now(),
      };
      if (room) {
        room.messages.push(msg);
        if (room.messages.length > 100) room.messages.shift();
      }
      io.to(roomId).emit('chat_message', msg);
    });

    // Quick Emoji Reaction
    socket.on('send_reaction', (payload: {
      roomId: string;
      emoji: string;
      senderName: string;
    }) => {
      if (!payload.roomId || !payload.emoji) return;
      const roomId = payload.roomId.toUpperCase();
      io.to(roomId).emit('reaction_received', {
        id: `rx_${Date.now()}`,
        emoji: payload.emoji,
        senderName: payload.senderName,
      });
    });

    // Restart / Rematch in room
    socket.on('restart_game', (payload: { roomId: string; newGameState: any }) => {
      if (!payload.roomId) return;
      const roomId = payload.roomId.toUpperCase();
      const room = rooms.get(roomId);
      if (room) {
        room.status = 'in_game';
        room.gameState = payload.newGameState;
        io.to(roomId).emit('game_restarted', { newGameState: payload.newGameState });
      }
    });

    // Leave Room (explicit user action)
    socket.on('leave_room', (payload: { roomId: string }) => {
      if (!payload.roomId) return;
      handlePlayerExit(socket, payload.roomId.toUpperCase(), true);
      if (currentRoomId === payload.roomId.toUpperCase()) {
        currentRoomId = null;
      }
    });

    socket.on('disconnect', () => {
      if (currentRoomId) {
        handlePlayerExit(socket, currentRoomId, false);
      }
    });

    function removeWaitingPlayer(roomId: string, token: string, socketId?: string) {
      const room = rooms.get(roomId);
      if (!room || room.status !== 'waiting') return;
      const target = room.players.find(p => (socketId ? p.socketId === socketId : p.token === token));
      if (!target) return;

      room.players = room.players.filter(p => p !== target);
      if (room.players.length === 0) {
        rooms.delete(roomId);
      } else {
        if (target.isHost && room.players[0]) {
          room.players[0].isHost = true;
          room.players[0].playerIndex = 0;
          room.players[0].isReady = true;
        }
        io.to(roomId).emit('room_updated', room);
      }
    }

    function handlePlayerExit(clientSocket: Socket, roomId: string, explicitLeave: boolean) {
      const room = rooms.get(roomId);
      if (!room) return;

      const leavingPlayer = room.players.find(p => p.socketId === clientSocket.id);
      if (!leavingPlayer) return;

      clearWaitingCleanupTimer(roomId, leavingPlayer.token);

      if (room.status === 'in_game') {
        leavingPlayer.connected = false;
        io.to(roomId).emit('player_disconnected', {
          playerIndex: leavingPlayer.playerIndex,
          playerName: leavingPlayer.name,
        });
      } else if (explicitLeave) {
        removeWaitingPlayer(roomId, leavingPlayer.token, clientSocket.id);
      } else {
        // Transient disconnect in waiting room: keep room alive for 120s so host/guest can switch apps or refresh
        leavingPlayer.connected = false;
        io.to(roomId).emit('room_updated', room);
        const timerKey = `${roomId}:${leavingPlayer.token}`;
        const timer = setTimeout(() => {
          waitingDisconnectTimers.delete(timerKey);
          const latestRoom = rooms.get(roomId);
          if (!latestRoom || latestRoom.status !== 'waiting') return;
          const p = latestRoom.players.find(pl => pl.token === leavingPlayer.token && !pl.connected);
          if (p) {
            removeWaitingPlayer(roomId, p.token, p.socketId);
          }
        }, 120 * 1000);
        waitingDisconnectTimers.set(timerKey, timer);
      }
      clientSocket.leave(roomId);
    }
  });

  // Periodic cleanup for stale rooms (inactive for more than 3 hours with no connected players)
  setInterval(() => {
    const now = Date.now();
    for (const [roomId, room] of rooms.entries()) {
      const anyConnected = room.players.some(p => p.connected);
      if (!anyConnected && (now - room.lastActivity > 3 * 60 * 60 * 1000)) {
        rooms.delete(roomId);
      }
    }
  }, 10 * 60 * 1000);

  // Vite middleware in development vs static serving in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        }
      },
    }));
    app.get('*', (req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on port ${PORT}`);
  });
}

startServer();
