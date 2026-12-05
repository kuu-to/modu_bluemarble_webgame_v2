import React, { useState, useEffect, useRef, useCallback } from 'react';
import { 
  Player, 
  CellState, 
  GameLogEntry, 
  GameModeConfig,
  GameOverResult,
  GoldenKeyCard, 
  FloatingEffect, 
  SpaceData, 
  GameSpeed, 
  SPEED_CONFIGS, 
  BoardBroadcastMessage, 
  PropertySalePlan
} from './types';
import { AirplaneColorId, AIRPLANE_CONFIGS } from './utils/airplaneConfig';
import { BOARD_SPACES, calculateToll, calculateSpaceValue } from './data/boardData';
import { getRandomGoldenKey } from './data/goldenKeyData';
import { soundManager } from './utils/audio';
import { decideAIBuilding, decideAITakeover, decideAISpaceTravelDestination } from './utils/ai';
import { createPlayersForMode } from './utils/playerPresets';
import { Board } from './components/Board';
import { Sidebar } from './components/Sidebar';
import { PurchaseModal } from './components/PurchaseModal';
import { TollModal } from './components/TollModal';
import { GoldenKeyModal } from './components/GoldenKeyModal';
import { TurnTransitionBanner } from './components/TurnTransitionBanner';
import { GameOverModal } from './components/GameOverModal';
import { ModeSelectModal } from './components/ModeSelectModal';
import { FloatingCashEffect } from './components/FloatingCashEffect';
import { GameSetupScreen } from './components/GameSetupScreen';
import { EmergencyDebtModal } from './components/EmergencyDebtModal';
import { StartUpgradeModal, getUpgradeableCities } from './components/StartUpgradeModal';
import { IslandModal } from './components/IslandModal';
import { ForceSellModal, ForceSellTargetBuilding } from './components/ForceSellModal';
import { GateScreen } from './components/GateScreen';
import { MultiplayerLobby } from './components/MultiplayerLobby';
import { WaitingRoom, WaitingRoomData } from './components/WaitingRoom';
import { InGameMultiplayerHUD, FloatingReaction } from './components/InGameMultiplayerHUD';
import { 
  getSocket, 
  getSavedAccessCode, 
  saveAccessCode, 
  clearAccessCode,
  getSavedGameSession,
  getTabGameSession,
  saveGameSession,
  clearGameSession,
  getOrCreateTabToken,
  createFreshPlayerToken,
  setTabToken,
  getSavedUserProfile,
  saveSavedUserProfile,
  SavedGameSession
} from './utils/socket';
import { Trophy } from 'lucide-react';

const INITIAL_MONEY = 300;
const SALARY_AMOUNT = 20;

export default function App() {
  // Screen views: 'gate' | 'lobby' | 'waiting' | 'setup' | 'playing'
  const [appScreen, setAppScreen] = useState<'gate' | 'lobby' | 'waiting' | 'setup' | 'playing'>(() => {
    const saved = getSavedAccessCode();
    const params = new URLSearchParams(window.location.search);
    const codeParam = params.get('code');
    if (codeParam === '964' || saved === '964') {
      saveAccessCode('964');
      return 'lobby';
    }
    return 'gate';
  });

  // Multiplayer socket state
  const [socketConnected, setSocketConnected] = useState<boolean>(false);
  const [isMultiplayer, setIsMultiplayer] = useState<boolean>(false);
  const [currentRoom, setCurrentRoom] = useState<WaitingRoomData | null>(null);
  const [myPlayerIndex, setMyPlayerIndex] = useState<number>(0);
  const [lobbyError, setLobbyError] = useState<string | null>(null);
  const [isLobbyLoading, setIsLobbyLoading] = useState<boolean>(false);
  const [myProfile, setMyProfile] = useState<{ name: string; color: AirplaneColorId }>(() => {
    const saved = getSavedUserProfile();
    if (saved && saved.name) {
      return {
        name: saved.name,
        color: (saved.color as AirplaneColorId) || 'red',
      };
    }
    return {
      name: '플레이어 1',
      color: 'red',
    };
  });
  const myProfileRef = useRef<{ name: string; color: AirplaneColorId }>(myProfile);
  const [invitedRoomCode, setInvitedRoomCode] = useState<string | null>(null);
  const [savedSession, setSavedSession] = useState<SavedGameSession | null>(() => getSavedGameSession());
  const playerTokenRef = useRef<string | null>(getOrCreateTabToken());

  // In-game multiplayer extras
  const [opponentConnected, setOpponentConnected] = useState<boolean>(true);
  const [floatingReactions, setFloatingReactions] = useState<FloatingReaction[]>([]);
  const [activeObserverModal, setActiveObserverModal] = useState<string | null>(null);
  const [activeObserverDetail, setActiveObserverDetail] = useState<string>('');

  // Game config & status
  const [gameConfig, setGameConfig] = useState<GameModeConfig>({
    humanCount: 2,
    aiCount: 0,
    speed: 'normal',
    timeLimitMinutes: 60,
  });
  const [isModeModalOpen, setIsModeModalOpen] = useState<boolean>(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);

  const currentSpeed: GameSpeed = gameConfig.speed || 'normal';
  const speedConfig = SPEED_CONFIGS[currentSpeed];

  // Players state
  const [players, setPlayers] = useState<Player[]>(() =>
    createPlayersForMode(2, 0, INITIAL_MONEY, undefined, ['red', 'blue'])
  );

  // Board Cells state
  const [cells, setCells] = useState<Record<number, CellState>>(() => {
    const init: Record<number, CellState> = {};
    BOARD_SPACES.forEach((s) => {
      init[s.id] = {
        owner: null,
        buildings: { hasVilla: false, hasBuilding: false, hasHotel: false, isLandmark: false },
        currentToll: 0,
      };
    });
    return init;
  });

  const [activePlayerIndex, setActivePlayerIndex] = useState<number>(0);
  const [turnCount, setTurnCount] = useState<number>(1);
  const [socialFund, setSocialFund] = useState<number>(50);

  const [isRolling, setIsRolling] = useState<boolean>(false);
  const [isTumbling, setIsTumbling] = useState<boolean>(false);
  const [isTurnBusy, setIsTurnBusy] = useState<boolean>(false);
  const [currentDice, setCurrentDice] = useState<[number, number]>([3, 4]);
  const [lastDice, setLastDice] = useState<[number, number] | null>(null);
  const [isDouble, setIsDouble] = useState<boolean>(false);
  const [doubleCount, setDoubleCount] = useState<number>(0);

  const [gameLogs, setGameLogs] = useState<GameLogEntry[]>([]);
  const [floatingEffects, setFloatingEffects] = useState<FloatingEffect[]>([]);
  const [turnBannerVisible, setTurnBannerVisible] = useState<boolean>(true);
  const [boardBroadcast, setBoardBroadcast] = useState<BoardBroadcastMessage | null>(null);

  // Active modal controls
  const [activeModal, setActiveModal] = useState<null | 'purchase' | 'toll' | 'golden_key' | 'space_travel' | 'game_over' | 'debt' | 'start_upgrade' | 'island' | 'force_sell_land' | 'force_sell_building'>(null);
  const [selectedWarpSpace, setSelectedWarpSpace] = useState<SpaceData | null>(null);
  const [currentGoldenKey, setCurrentGoldenKey] = useState<GoldenKeyCard | null>(null);
  const [goldenKeyContext, setGoldenKeyContext] = useState<{
    card: GoldenKeyCard;
    player: Player;
    currentTurnSeq: number;
    rolledDouble: boolean;
  } | null>(null);
  const [currentTollData, setCurrentTollData] = useState<{ space: SpaceData; owner: Player; payer: Player } | null>(null);
  const [debtModalData, setDebtModalData] = useState<{
    payer: Player;
    debtAmount: number;
    totalRequiredAmount?: number;
    recipient: Player | null;
    reasonText: string;
    rolledDouble?: boolean;
    onSuccess: (updatedPayer: Player, updatedRecipient: Player | null) => void;
  } | null>(null);
  const [gameOverData, setGameOverData] = useState<GameOverResult | null>(null);
  const [showGameOverModal, setShowGameOverModal] = useState<boolean>(false);
  const [lastDecisionNotice, setLastDecisionNotice] = useState<string | null>(null);

  // Concurrency refs
  const turnSeqRef = useRef<number>(1);
  const timersRef = useRef<number[]>([]);
  const broadcastTimeoutRef = useRef<number | null>(null);
  const lastDecisionNoticeTimeoutRef = useRef<number | null>(null);
  const boardBroadcastRef = useRef<BoardBroadcastMessage | null>(null);
  const dismissedBroadcastIdsRef = useRef<Set<string>>(new Set());
  const lastActionBroadcastTimeRef = useRef<number>(0);

  const playersRef = useRef<Player[]>(players);
  const cellsRef = useRef<Record<number, CellState>>(cells);
  const activePlayerIndexRef = useRef<number>(activePlayerIndex);
  const isTurnBusyRef = useRef<boolean>(false);
  const doubleCountRef = useRef<number>(0);
  const rolledDoubleRef = useRef<boolean>(false);
  const gameOverDataRef = useRef<GameOverResult | null>(null);
  const currentRoomRef = useRef<WaitingRoomData | null>(null);
  const isMultiplayerRef = useRef<boolean>(isMultiplayer);
  const myPlayerIndexRef = useRef<number>(myPlayerIndex);
  const handledInviteRoomRef = useRef<string | null>(null);
  const socialFundRef = useRef<number>(socialFund);
  const goldenKeyRolledDoubleRef = useRef<boolean>(false);
  const turnBannerTimeoutRef = useRef<number | null>(null);
  const turnBannerNonceRef = useRef<number>(0);
  const lastHandledTurnBannerNonceRef = useRef<number>(0);
  const turnCountRef = useRef<number>(turnCount);
  const bannerDurationRef = useRef<number>(speedConfig.bannerDurationMs);
  const remainingSecondsRef = useRef<number | null>(remainingSeconds);

  useEffect(() => { playersRef.current = players; }, [players]);
  useEffect(() => { cellsRef.current = cells; }, [cells]);
  useEffect(() => { activePlayerIndexRef.current = activePlayerIndex; }, [activePlayerIndex]);
  useEffect(() => { isTurnBusyRef.current = isTurnBusy; }, [isTurnBusy]);
  useEffect(() => { doubleCountRef.current = doubleCount; }, [doubleCount]);
  useEffect(() => { currentRoomRef.current = currentRoom; }, [currentRoom]);
  useEffect(() => { isMultiplayerRef.current = isMultiplayer; }, [isMultiplayer]);
  useEffect(() => { myPlayerIndexRef.current = myPlayerIndex; }, [myPlayerIndex]);
  useEffect(() => { socialFundRef.current = socialFund; }, [socialFund]);
  useEffect(() => { turnCountRef.current = turnCount; }, [turnCount]);
  useEffect(() => { bannerDurationRef.current = speedConfig.bannerDurationMs; }, [speedConfig.bannerDurationMs]);
  useEffect(() => { remainingSecondsRef.current = remainingSeconds; }, [remainingSeconds]);

  const triggerTurnBanner = useCallback((durationMs?: number) => {
    if (turnBannerTimeoutRef.current) {
      window.clearTimeout(turnBannerTimeoutRef.current);
      turnBannerTimeoutRef.current = null;
    }
    soundManager.playTurnSwitch();
    setTurnBannerVisible(true);
    turnBannerTimeoutRef.current = window.setTimeout(() => {
      setTurnBannerVisible(false);
      turnBannerTimeoutRef.current = null;
    }, durationMs ?? bannerDurationRef.current);
  }, []);

  // Decision Notice Helper (Visible in multiplayer top HUD and synchronized)
  const setDecisionNotice = useCallback((notice: string | null) => {
    if (lastDecisionNoticeTimeoutRef.current) {
      window.clearTimeout(lastDecisionNoticeTimeoutRef.current);
      lastDecisionNoticeTimeoutRef.current = null;
    }
    setLastDecisionNotice(notice);
    if (notice) {
      lastDecisionNoticeTimeoutRef.current = window.setTimeout(() => {
        setLastDecisionNotice(null);
        lastDecisionNoticeTimeoutRef.current = null;
      }, 5000);
    }
  }, []);

  // Restore game state from remote sync or reconnect snapshot
  const restoreGameState = useCallback((incomingState: any) => {
    if (!incomingState) return;

    const prevActiveIdx = activePlayerIndexRef.current;

    if (incomingState.cells) {
      setCells(incomingState.cells);
      cellsRef.current = incomingState.cells;
    }
    if (incomingState.players) {
      setPlayers(incomingState.players);
      playersRef.current = incomingState.players;
    }
    if (incomingState.activePlayerIndex !== undefined) {
      setActivePlayerIndex(incomingState.activePlayerIndex);
      activePlayerIndexRef.current = incomingState.activePlayerIndex;

      // If it is now my turn, make sure busy and rolling states are cleared so roll button is never stuck
      const isNowMyTurn = !isMultiplayerRef.current || (incomingState.activePlayerIndex === myPlayerIndexRef.current);
      if (isNowMyTurn) {
        setIsTurnBusy(false);
        setIsRolling(false);
        setIsTumbling(false);
        const me = (incomingState.players || playersRef.current)[incomingState.activePlayerIndex];
        if (me && me.islandTurnsLeft > 0) {
          setActiveModal('island');
        } else if (activeModal !== 'game_over') {
          setActiveModal(null);
        }
      } else {
        // Opponent turn
        if (activeModal !== 'game_over') {
          setActiveModal(null);
        }
        setIsTurnBusy(false);
      }
    }
    if (incomingState.turnCount !== undefined) {
      turnCountRef.current = incomingState.turnCount;
      setTurnCount(incomingState.turnCount);
    }
    if (incomingState.turnBannerNonce !== undefined) {
      turnBannerNonceRef.current = Math.max(turnBannerNonceRef.current, incomingState.turnBannerNonce);
      if (incomingState.turnBannerNonce > lastHandledTurnBannerNonceRef.current) {
        lastHandledTurnBannerNonceRef.current = incomingState.turnBannerNonce;
        triggerTurnBanner();
      }
    } else if (incomingState.activePlayerIndex !== undefined && incomingState.activePlayerIndex !== prevActiveIdx) {
      triggerTurnBanner();
    }
    if (incomingState.socialFund !== undefined) {
      socialFundRef.current = incomingState.socialFund;
      setSocialFund(incomingState.socialFund);
    }
    if (incomingState.remainingSeconds !== undefined) {
      if (incomingState.remainingSeconds === null) {
        remainingSecondsRef.current = null;
        setRemainingSeconds(null);
      } else if (
        remainingSecondsRef.current === null ||
        incomingState.remainingSeconds === 0 ||
        Math.abs(remainingSecondsRef.current - incomingState.remainingSeconds) > 2
      ) {
        remainingSecondsRef.current = incomingState.remainingSeconds;
        setRemainingSeconds(incomingState.remainingSeconds);
      }
    }
    if (incomingState.currentDice) {
      setCurrentDice(incomingState.currentDice);
    }
    if (incomingState.lastDice) {
      setLastDice(incomingState.lastDice);
    }
    if (incomingState.isDouble !== undefined) {
      setIsDouble(incomingState.isDouble);
    }
    if (incomingState.doubleCount !== undefined) {
      setDoubleCount(incomingState.doubleCount);
      doubleCountRef.current = incomingState.doubleCount;
    }
    if (incomingState.gameLogs && Array.isArray(incomingState.gameLogs)) {
      setGameLogs(incomingState.gameLogs);
    }
    if (incomingState.gameOverData) {
      setGameOverData(incomingState.gameOverData);
      gameOverDataRef.current = incomingState.gameOverData;
      setShowGameOverModal(true);
      setActiveModal('game_over');
    }

    if (incomingState.activeObserverModal) {
      setActiveObserverModal(incomingState.activeObserverModal);
      setActiveObserverDetail(incomingState.activeObserverDetail || '');
    } else {
      setActiveObserverModal(null);
      setActiveObserverDetail('');
    }

    if (incomingState.lastDecisionNotice !== undefined) {
      setDecisionNotice(incomingState.lastDecisionNotice);
    }

    if (incomingState.boardBroadcast !== undefined) {
      const incomingBc = incomingState.boardBroadcast as BoardBroadcastMessage | null;
      if (incomingBc === null) {
        const currentBc = boardBroadcastRef.current;
        // Only clear if there isn't a very recent local broadcast (< 500ms)
        if (currentBc && (Date.now() - (currentBc.timestamp || 0) > 500)) {
          if (broadcastTimeoutRef.current) {
            window.clearTimeout(broadcastTimeoutRef.current);
            broadcastTimeoutRef.current = null;
          }
          dismissedBroadcastIdsRef.current.add(currentBc.id);
          setBoardBroadcast(null);
          boardBroadcastRef.current = null;
        }
      } else {
        const incomingTs = incomingBc.timestamp || Date.now();
        const ageMs = Math.max(0, Date.now() - incomingTs);
        const currentBc = boardBroadcastRef.current;
        const alreadyDismissed = dismissedBroadcastIdsRef.current.has(incomingBc.id);
        const alreadyShowingSame = currentBc?.id === incomingBc.id;
        const currentIsNewer = Boolean(currentBc && (currentBc.timestamp || 0) > incomingTs);

        if (!alreadyDismissed && !alreadyShowingSame && !currentIsNewer && ageMs < 6000) {
          if (broadcastTimeoutRef.current) {
            window.clearTimeout(broadcastTimeoutRef.current);
            broadcastTimeoutRef.current = null;
          }
          setBoardBroadcast(incomingBc);
          boardBroadcastRef.current = incomingBc;
          if (incomingBc.category !== 'turn' && incomingBc.category !== 'roll') {
            lastActionBroadcastTimeRef.current = incomingTs;
          }
          const remainingMs = Math.max(1200, 6000 - ageMs);
          broadcastTimeoutRef.current = window.setTimeout(() => {
            dismissedBroadcastIdsRef.current.add(incomingBc.id);
            if (boardBroadcastRef.current?.id === incomingBc.id) {
              setBoardBroadcast(null);
              boardBroadcastRef.current = null;
            }
            broadcastTimeoutRef.current = null;
          }, remainingMs);
        }
      }
    }
  }, [setDecisionNotice, triggerTurnBanner]);

  // Timers
  const registerTimer = useCallback((fn: () => void, delayMs: number, expectedTurnSeq?: number) => {
    const timerId = window.setTimeout(() => {
      timersRef.current = timersRef.current.filter(t => t !== timerId);
      if (expectedTurnSeq !== undefined && expectedTurnSeq !== turnSeqRef.current) return;
      fn();
    }, delayMs);
    timersRef.current.push(timerId);
    return timerId;
  }, []);

  const registerInterval = useCallback((fn: () => void, intervalMs: number) => {
    const intervalId = window.setInterval(fn, intervalMs);
    timersRef.current.push(intervalId);
    return intervalId;
  }, []);

  const clearAllGameTimers = useCallback(() => {
    timersRef.current.forEach(t => {
      window.clearTimeout(t);
      window.clearInterval(t);
    });
    timersRef.current = [];
    if (broadcastTimeoutRef.current) {
      window.clearTimeout(broadcastTimeoutRef.current);
      broadcastTimeoutRef.current = null;
    }
    if (lastDecisionNoticeTimeoutRef.current) {
      window.clearTimeout(lastDecisionNoticeTimeoutRef.current);
      lastDecisionNoticeTimeoutRef.current = null;
    }
    if (turnBannerTimeoutRef.current) {
      window.clearTimeout(turnBannerTimeoutRef.current);
      turnBannerTimeoutRef.current = null;
    }
    setBoardBroadcast(null);
    boardBroadcastRef.current = null;
    dismissedBroadcastIdsRef.current.clear();
    soundManager.stopAll();
  }, []);

  const triggerBroadcast = useCallback((
    msg: Omit<BoardBroadcastMessage, 'id' | 'timestamp'> | BoardBroadcastMessage,
    emitSync: boolean = true
  ) => {
    if (broadcastTimeoutRef.current) {
      window.clearTimeout(broadcastTimeoutRef.current);
      broadcastTimeoutRef.current = null;
    }
    const existingMsg = msg as Partial<BoardBroadcastMessage>;
    const fullMsg: BoardBroadcastMessage = {
      ...msg,
      id: existingMsg.id || `bc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: existingMsg.timestamp || Date.now(),
    };
    if (dismissedBroadcastIdsRef.current.has(fullMsg.id)) {
      return;
    }
    if (dismissedBroadcastIdsRef.current.size > 100) {
      dismissedBroadcastIdsRef.current.clear();
    }
    if (msg.category !== 'turn' && msg.category !== 'roll') {
      lastActionBroadcastTimeRef.current = fullMsg.timestamp;
    }
    setBoardBroadcast(fullMsg);
    boardBroadcastRef.current = fullMsg;

    if (emitSync && isMultiplayerRef.current && currentRoomRef.current) {
      const socket = getSocket();
      socket.emit('board_broadcast', {
        roomId: currentRoomRef.current.id,
        msg: fullMsg,
      });
    }

    const ageMs = Math.max(0, Date.now() - fullMsg.timestamp);
    const ttlMs = Math.max(1200, 6000 - ageMs);
    broadcastTimeoutRef.current = window.setTimeout(() => {
      dismissedBroadcastIdsRef.current.add(fullMsg.id);
      if (boardBroadcastRef.current?.id === fullMsg.id) {
        setBoardBroadcast(null);
        boardBroadcastRef.current = null;
      }
      broadcastTimeoutRef.current = null;
      if (emitSync && isMultiplayerRef.current && currentRoomRef.current) {
        const socket = getSocket();
        socket.emit('board_broadcast_clear', {
          roomId: currentRoomRef.current.id,
        });
      }
    }, ttlMs);
  }, []);

  useEffect(() => {
    soundManager.enabled = soundEnabled;
  }, [soundEnabled]);

  // Handle Game Time Limit Expiration
  const handleTimeExpired = useCallback(() => {
    if (gameOverDataRef.current) return;
    const playerList = playersRef.current;
    if (!playerList.length) return;

    const sorted = [...playerList].sort((a, b) => {
      if (a.isBankrupt !== b.isBankrupt) return a.isBankrupt ? 1 : -1;
      return b.totalAssets - a.totalAssets;
    });

    const winner = sorted[0];
    soundManager.playVictory();
    const result: GameOverResult = {
      winner,
      rankings: sorted,
      reason: '⏱️ 제한 시간 종료! 총 자산(땅+건물+현금-빚) 최고 보유자 승리!',
    };
    setGameOverData(result);
    gameOverDataRef.current = result;
    setShowGameOverModal(true);
    setActiveModal('game_over');
    setIsTurnBusy(false);
    setIsRolling(false);
    setIsTumbling(false);
    triggerBroadcast({
      category: 'turn',
      playerId: winner.id,
      playerName: winner.name,
      playerColor: winner.color,
      isAI: winner.isAI,
      title: `🏆 [${winner.name}] 제한 시간 종료 최종 우승!`,
      detail: `최종 순자산 ${winner.totalAssets}만 원으로 1위를 차지했습니다!`,
      badge: '시간 종료 승리',
      badgeColor: 'amber',
    });

    if (isMultiplayerRef.current && currentRoomRef.current) {
      const socket = getSocket();
      socket.emit('sync_game_state', {
        roomId: currentRoomRef.current.id,
        gameState: {
          players: playersRef.current,
          cells: cellsRef.current,
          activePlayerIndex: activePlayerIndexRef.current,
          turnCount: turnCountRef.current,
          turnBannerNonce: turnBannerNonceRef.current,
          socialFund: socialFundRef.current,
          remainingSeconds: 0,
          gameOverData: result,
          activeModal: 'game_over',
        },
      });
    }
  }, [triggerBroadcast]);

  // Time Limit Countdown Interval
  const isTimerActive = appScreen === 'playing' && remainingSeconds !== null && remainingSeconds > 0 && !gameOverData;
  const isTimeExpired = appScreen === 'playing' && remainingSeconds !== null && remainingSeconds <= 0 && !gameOverData;

  useEffect(() => {
    if (isTimeExpired) {
      handleTimeExpired();
      return;
    }
    if (!isTimerActive) return;

    const timer = window.setInterval(() => {
      setRemainingSeconds(prev => {
        if (prev === null) return null;
        const next = prev > 0 ? prev - 1 : 0;
        remainingSecondsRef.current = next;
        return next;
      });
    }, 1000);

    return () => window.clearInterval(timer);
  }, [isTimerActive, isTimeExpired, handleTimeExpired]);

  // Floating cash animation (synced to both players in multiplayer)
  const showFloatingEffect = useCallback((
    playerId: number,
    amount: number,
    isPositive: boolean,
    emitSync: boolean = true,
    playerNameOverride?: string
  ) => {
    const resolvedPlayerName = playerNameOverride || playersRef.current.find(p => p.id === playerId)?.name;
    const newFx: FloatingEffect = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      playerId,
      playerName: resolvedPlayerName,
      amount,
      isPositive,
      text: `${isPositive ? '+' : '-'}${amount}만 원`,
      x: 50 + (playerId % 2 === 0 ? -15 : 15),
      y: 50,
    };
    setFloatingEffects(prev => [...prev, newFx]);
    window.setTimeout(() => {
      setFloatingEffects(prev => prev.filter(f => f.id !== newFx.id));
    }, 1800);

    if (emitSync && isMultiplayerRef.current && currentRoomRef.current) {
      const socket = getSocket();
      socket.emit('floating_effect', {
        roomId: currentRoomRef.current.id,
        effect: {
          playerId,
          playerName: resolvedPlayerName,
          amount,
          isPositive,
        },
      });
    }
  }, []);

  // Log
  const addLog = (playerId: number, text: string, type: GameLogEntry['type'], emitSync: boolean = true) => {
    const timeStr = new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const entry: GameLogEntry = {
      id: Math.random().toString(),
      playerId,
      text,
      type,
      timestamp: timeStr,
    };
    setGameLogs(prev => [...prev, entry]);
    if (emitSync && isMultiplayerRef.current && currentRoomRef.current) {
      const socket = getSocket();
      socket.emit('add_game_log', {
        roomId: currentRoomRef.current.id,
        entry,
      });
    }
  };

  // Recalculate total assets
  const updateTotalAssets = (updatedPlayers: Player[], updatedCells: Record<number, CellState>) => {
    return updatedPlayers.map(p => {
      let propertySum = 0;
      let count = 0;
      Object.entries(updatedCells).forEach(([idStr, cell]) => {
        if (cell.owner === p.id) {
          count++;
          const space = BOARD_SPACES[Number(idStr)];
          if (space) {
            propertySum += calculateSpaceValue(space, cell.buildings);
          }
        }
      });
      const netAssets = Math.max(0, p.money + propertySum - (p.debt || 0));
      return {
        ...p,
        totalAssets: netAssets,
        ownedCityCount: count,
      };
    });
  };

  // State Broadcast Helper for Realtime Sync
  const broadcastSyncState = (overrides?: Partial<any>) => {
    if (!isMultiplayerRef.current || !currentRoomRef.current) return;
    const socket = getSocket();

    const effectiveActiveModal = (overrides && 'activeModal' in overrides)
      ? overrides.activeModal
      : activeModal;

    let defaultObserverDetail = '';
    if (effectiveActiveModal === 'purchase') {
      defaultObserverDetail = `${playersRef.current[activePlayerIndexRef.current]?.name}님이 토지/건물 구매를 검토하고 있습니다.`;
    } else if (effectiveActiveModal === 'toll') {
      defaultObserverDetail = `${playersRef.current[activePlayerIndexRef.current]?.name}님이 통행료 지불 및 인수 여부를 결정 중입니다.`;
    } else if (effectiveActiveModal === 'space_travel') {
      defaultObserverDetail = `${playersRef.current[activePlayerIndexRef.current]?.name}님이 우주여행 목적지를 선택하고 있습니다.`;
    } else if (effectiveActiveModal === 'golden_key') {
      defaultObserverDetail = `${playersRef.current[activePlayerIndexRef.current]?.name}님이 황금열쇠 카드를 확인하고 있습니다.`;
    } else if (effectiveActiveModal === 'island') {
      defaultObserverDetail = `${playersRef.current[activePlayerIndexRef.current]?.name}님이 무인도 탈출 작전을 선택하고 있습니다.`;
    } else if (effectiveActiveModal === 'debt') {
      defaultObserverDetail = `${playersRef.current[activePlayerIndexRef.current]?.name}님이 부채 해결을 진행 중입니다.`;
    } else if (effectiveActiveModal === 'start_upgrade') {
      defaultObserverDetail = `${playersRef.current[activePlayerIndexRef.current]?.name}님이 출발점 원격 증축을 검토하고 있습니다.`;
    } else if (effectiveActiveModal === 'force_sell_land') {
      defaultObserverDetail = `${playersRef.current[activePlayerIndexRef.current]?.name}님이 강제 매각할 토지를 선택하고 있습니다.`;
    } else if (effectiveActiveModal === 'force_sell_building') {
      defaultObserverDetail = `${playersRef.current[activePlayerIndexRef.current]?.name}님이 강제 철거 매각할 건물을 선택하고 있습니다.`;
    }

    const effectiveObserverModal = (overrides && 'activeObserverModal' in overrides)
      ? overrides.activeObserverModal
      : effectiveActiveModal;

    const effectiveObserverDetail = (overrides && 'activeObserverDetail' in overrides)
      ? overrides.activeObserverDetail
      : (effectiveObserverModal ? defaultObserverDetail : '');

    const effectiveLastDecisionNotice = (overrides && 'lastDecisionNotice' in overrides)
      ? overrides.lastDecisionNotice
      : lastDecisionNotice;

    const freshBoardBroadcast =
      boardBroadcastRef.current && (Date.now() - (boardBroadcastRef.current.timestamp || 0) < 6000)
        ? boardBroadcastRef.current
        : null;

    const payload = {
      players: playersRef.current,
      cells: cellsRef.current,
      activePlayerIndex: activePlayerIndexRef.current,
      turnCount: turnCountRef.current,
      turnBannerNonce: turnBannerNonceRef.current,
      socialFund: socialFundRef.current,
      currentDice,
      lastDice,
      isDouble,
      doubleCount: doubleCountRef.current,
      activeModal: effectiveActiveModal,
      activeObserverModal: effectiveObserverModal,
      activeObserverDetail: effectiveObserverDetail,
      lastDecisionNotice: effectiveLastDecisionNotice,
      boardBroadcast: freshBoardBroadcast,
      remainingSeconds: remainingSecondsRef.current,
      gameOverData: gameOverDataRef.current,
      gameLogs,
      ...overrides,
    };
    socket.emit('sync_game_state', {
      roomId: currentRoomRef.current.id,
      gameState: payload,
    });
  };

  const isGatePassed = appScreen !== 'gate';

  // Socket Connection & Event Listeners
  useEffect(() => {
    if (!isGatePassed) return;

    const socket = getSocket('964');

    function onConnect() {
      setSocketConnected(true);
      setLobbyError(null);

      // Re-attach socket to active room ONLY if socket is not already bound to the room in state,
      // or if this tab has a persisted in-game session after a reload.
      const tabSession = getTabGameSession();
      const currentActiveRoom = currentRoomRef.current;
      const alreadyBoundToRoom = Boolean(
        currentActiveRoom &&
        socket.id &&
        currentActiveRoom.players.some(p => p.socketId === socket.id)
      );
      if (alreadyBoundToRoom) return;

      const rId = currentActiveRoom?.id || tabSession?.roomId;
      const tok = playerTokenRef.current || tabSession?.playerToken;
      const pIdx = currentActiveRoom ? myPlayerIndexRef.current : tabSession?.playerIndex;
      const pName = tabSession?.playerName || myProfile.name;

      if (rId && (isMultiplayerRef.current || (tabSession && tabSession.status === 'in_game'))) {
        socket.emit('reconnect_room', {
          roomId: rId,
          playerToken: tok,
          playerIndex: pIdx,
          playerName: pName,
        }, (res: any) => {
          if (res?.success) {
            setCurrentRoom(res.room);
            setMyPlayerIndex(res.myPlayerIndex);
            myPlayerIndexRef.current = res.myPlayerIndex;
            if (res.playerToken) {
              playerTokenRef.current = res.playerToken;
              setTabToken(res.playerToken);
            }
            setIsMultiplayer(true);
            setOpponentConnected(true);

            if (res.status === 'in_game' || res.room?.status === 'in_game') {
              if (res.gameState) {
                restoreGameState(res.gameState);
              }
              setAppScreen('playing');
              const meInRoom = res.room?.players?.find((p: any) => p.playerIndex === res.myPlayerIndex);
              saveGameSession({
                roomId: res.roomId,
                playerToken: res.playerToken || tok || '',
                playerIndex: res.myPlayerIndex,
                playerName: meInRoom?.name || pName,
                playerColor: meInRoom?.color || myProfile.color,
                status: 'in_game',
              });
              setSavedSession(getSavedGameSession());
            }
          } else if (currentActiveRoom && currentActiveRoom.status === 'waiting') {
            setCurrentRoom(null);
            setIsMultiplayer(false);
            clearGameSession();
            setSavedSession(getSavedGameSession());
            setAppScreen('lobby');
            setLobbyError(res?.error || '대기실 연결이 만료되었습니다. 새 방을 만들거나 다시 입장해주세요.');
          }
        });
      }
    }

    function onDisconnect() {
      setSocketConnected(false);
    }

    function onConnectError() {
      setSocketConnected(false);
      setIsLobbyLoading(false);
    }

    function onRoomUpdated(updatedRoom: WaitingRoomData) {
      setCurrentRoom(updatedRoom);
      const myInRoom = updatedRoom.players.find(p => p.socketId === socket.id)
        || updatedRoom.players.find(p => playerTokenRef.current && p.token === playerTokenRef.current);
      if (myInRoom) {
        setMyPlayerIndex(myInRoom.playerIndex);
        myPlayerIndexRef.current = myInRoom.playerIndex;
      }
      if (isMultiplayerRef.current) {
        setOpponentConnected(updatedRoom.players.every(p => p.connected));
      }
    }

    function onPlayerDisconnected(data: { playerIndex: number; playerName: string }) {
      if (isMultiplayerRef.current) {
        setOpponentConnected(false);
        addLog(data.playerIndex, `⚠️ [${data.playerName}] 님의 연결이 일시적으로 끊겼습니다. 재접속 대기 중...`, 'event');
      }
    }

    function onPlayerReconnected(data: { playerIndex: number; playerName?: string }) {
      if (isMultiplayerRef.current) {
        setOpponentConnected(true);
        addLog(data.playerIndex, `🟢 [${data.playerName || '상대방'}] 님이 게임에 다시 연결되었습니다!`, 'event');
        // Immediate sync to give reconnected player fresh state
        broadcastSyncState();
      }
    }

    function onRequestStateSync() {
      if (isMultiplayerRef.current) {
        broadcastSyncState();
      }
    }

    function onGameStarted(data: { room: WaitingRoomData; initialGameState: any }) {
      setCurrentRoom(data.room);
      setIsMultiplayer(true);
      setOpponentConnected(true);

      const meInRoom = data.room.players.find(p => p.socketId === socket.id)
        || data.room.players.find(p => playerTokenRef.current && p.token === playerTokenRef.current);
      const resolvedMyIndex = meInRoom ? meInRoom.playerIndex : myPlayerIndexRef.current;
      setMyPlayerIndex(resolvedMyIndex);
      myPlayerIndexRef.current = resolvedMyIndex;

      saveGameSession({
        roomId: data.room.id,
        playerToken: playerTokenRef.current || meInRoom?.token || '',
        playerIndex: resolvedMyIndex,
        playerName: meInRoom?.name || myProfile.name,
        playerColor: meInRoom?.color || myProfile.color,
        status: 'in_game',
      });
      setSavedSession(getSavedGameSession());

      // Initialize from room config
      const p1 = data.room.players[0];
      const p2 = data.room.players[1];

      const newPlayers: Player[] = [
        {
          id: 0,
          name: p1.name,
          avatar: `https://api.dicebear.com/7.x/bottts/svg?seed=${encodeURIComponent(p1.name)}`,
          airplaneColor: (p1.color as AirplaneColorId) || 'red',
          color: AIRPLANE_CONFIGS[p1.color as AirplaneColorId]?.primaryColor || '#ef4444',
          glowColor: AIRPLANE_CONFIGS[p1.color as AirplaneColorId]?.glowColor || '#fca5a5',
          secondaryColor: AIRPLANE_CONFIGS[p1.color as AirplaneColorId]?.secondaryColor || '#b91c1c',
          pos: 0,
          prevPos: 0,
          money: data.room.config.initialMoney || INITIAL_MONEY,
          totalAssets: data.room.config.initialMoney || INITIAL_MONEY,
          isAI: false,
          islandTurnsLeft: 0,
          hasIslandEscapeCard: 0,
          freePassCards: 0,
          spaceTravelQueued: false,
          isBankrupt: false,
          ownedCityCount: 0,
          debt: 0,
          hasUsedLoan: false,
        },
        {
          id: 1,
          name: p2.name,
          avatar: `https://api.dicebear.com/7.x/bottts/svg?seed=${encodeURIComponent(p2.name)}`,
          airplaneColor: (p2.color as AirplaneColorId) || 'blue',
          color: AIRPLANE_CONFIGS[p2.color as AirplaneColorId]?.primaryColor || '#2563eb',
          glowColor: AIRPLANE_CONFIGS[p2.color as AirplaneColorId]?.glowColor || '#93c5fd',
          secondaryColor: AIRPLANE_CONFIGS[p2.color as AirplaneColorId]?.secondaryColor || '#1d4ed8',
          pos: 0,
          prevPos: 0,
          money: data.room.config.initialMoney || INITIAL_MONEY,
          totalAssets: data.room.config.initialMoney || INITIAL_MONEY,
          isAI: false,
          islandTurnsLeft: 0,
          hasIslandEscapeCard: 0,
          freePassCards: 0,
          spaceTravelQueued: false,
          isBankrupt: false,
          ownedCityCount: 0,
          debt: 0,
          hasUsedLoan: false,
        },
      ];

      const initCells: Record<number, CellState> = {};
      BOARD_SPACES.forEach((s) => {
        initCells[s.id] = {
          owner: null,
          buildings: { hasVilla: false, hasBuilding: false, hasHotel: false, isLandmark: false },
          currentToll: 0,
        };
      });

      setPlayers(newPlayers);
      playersRef.current = newPlayers;
      setCells(initCells);
      cellsRef.current = initCells;
      setActivePlayerIndex(0);
      activePlayerIndexRef.current = 0;
      turnCountRef.current = 1;
      turnBannerNonceRef.current = 0;
      lastHandledTurnBannerNonceRef.current = 0;
      setTurnCount(1);
      socialFundRef.current = 50;
      setSocialFund(50);
      setGameConfig(prev => ({
        ...prev,
        speed: data.room.config.speed,
        timeLimitMinutes: data.room.config.timeLimitMinutes,
      }));

      if (data.room.config.timeLimitMinutes > 0) {
        const totalSec = data.room.config.timeLimitMinutes * 60;
        remainingSecondsRef.current = totalSec;
        setRemainingSeconds(totalSec);
      } else {
        remainingSecondsRef.current = null;
        setRemainingSeconds(null);
      }

      setGameOverData(null);
      gameOverDataRef.current = null;
      setShowGameOverModal(false);
      setActiveModal(null);
      setActiveObserverModal(null);
      setGameLogs([]);

      setAppScreen('playing');

      dismissedBroadcastIdsRef.current.clear();
      addLog(0, `🎲 실시간 2인 대전 시작! [${p1.name}] VS [${p2.name}]`, 'event');
      triggerBroadcast({
        category: 'turn',
        playerId: 0,
        playerName: p1.name,
        playerColor: p1.color,
        isAI: false,
        title: `🎮 실시간 대전 시작! [${p1.name}] 선공 차례`,
        detail: '주사위를 굴려 부를 축적하고 승리하세요!',
        badge: '1라운드 시작',
        badgeColor: 'emerald',
      }, false);
      triggerTurnBanner(SPEED_CONFIGS[data.room.config.speed].bannerDurationMs);
    }

    function onRemoteDiceRolled(payload: {
      dice: [number, number];
      isDouble: boolean;
      doubleCount: number;
      playerIndex: number;
      isIslandEscape?: boolean;
    }) {
      executeRemoteRollAnimation(payload.dice, payload.isDouble, payload.doubleCount, payload.playerIndex, payload.isIslandEscape);
    }

    function onGameStateSynced(incomingState: any) {
      restoreGameState(incomingState);
    }

    function onChatMessage(msg: any) {
      setCurrentRoom(prev => {
        if (!prev) return null;
        return {
          ...prev,
          messages: [...prev.messages, msg],
        };
      });
    }

    function onReactionReceived(data: { id: string; emoji: string; senderName: string }) {
      soundManager.playTilePass();
      setFloatingReactions(prev => [...prev, data]);
      setTimeout(() => {
        setFloatingReactions(prev => prev.filter(r => r.id !== data.id));
      }, 2400);
    }

    function onBoardBroadcast(payload: { msg: Omit<BoardBroadcastMessage, 'id' | 'timestamp'> | BoardBroadcastMessage }) {
      if (payload?.msg) {
        triggerBroadcast(payload.msg, false);
      }
    }

    function onBoardBroadcastClear() {
      if (broadcastTimeoutRef.current) {
        window.clearTimeout(broadcastTimeoutRef.current);
        broadcastTimeoutRef.current = null;
      }
      if (boardBroadcastRef.current?.id) {
        dismissedBroadcastIdsRef.current.add(boardBroadcastRef.current.id);
      }
      setBoardBroadcast(null);
      boardBroadcastRef.current = null;
    }

    function onAddGameLog(payload: { entry: GameLogEntry }) {
      if (payload?.entry) {
        setGameLogs(prev => [...prev, payload.entry]);
      }
    }

    function onFloatingEffect(payload: { effect: { playerId: number; playerName?: string; amount: number; isPositive: boolean } }) {
      if (payload?.effect) {
        showFloatingEffect(
          payload.effect.playerId,
          payload.effect.amount,
          payload.effect.isPositive,
          false,
          payload.effect.playerName
        );
      }
    }

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onConnectError);
    socket.on('room_updated', onRoomUpdated);
    socket.on('player_disconnected', onPlayerDisconnected);
    socket.on('player_reconnected', onPlayerReconnected);
    socket.on('request_state_sync', onRequestStateSync);
    socket.on('game_started', onGameStarted);
    socket.on('dice_rolled', onRemoteDiceRolled);
    socket.on('game_state_synced', onGameStateSynced);
    socket.on('chat_message', onChatMessage);
    socket.on('reaction_received', onReactionReceived);
    socket.on('board_broadcast', onBoardBroadcast);
    socket.on('board_broadcast_clear', onBoardBroadcastClear);
    socket.on('add_game_log', onAddGameLog);
    socket.on('floating_effect', onFloatingEffect);

    if (socket.connected) {
      onConnect();
    }

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
      socket.off('room_updated', onRoomUpdated);
      socket.off('player_disconnected', onPlayerDisconnected);
      socket.off('player_reconnected', onPlayerReconnected);
      socket.off('request_state_sync', onRequestStateSync);
      socket.off('game_started', onGameStarted);
      socket.off('dice_rolled', onRemoteDiceRolled);
      socket.off('game_state_synced', onGameStateSynced);
      socket.off('chat_message', onChatMessage);
      socket.off('reaction_received', onReactionReceived);
      socket.off('board_broadcast', onBoardBroadcast);
      socket.off('board_broadcast_clear', onBoardBroadcastClear);
      socket.off('add_game_log', onAddGameLog);
      socket.off('floating_effect', onFloatingEffect);
    };
  }, [isGatePassed, registerTimer, restoreGameState, showFloatingEffect, triggerTurnBanner]);

  // Check URL query param for room code on mount or auto-reconnect recent in-game session
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room');
    const normalizedRoom = roomParam ? roomParam.replace(/\s+/g, '').trim().toUpperCase() : '';
    if (normalizedRoom && appScreen === 'lobby' && handledInviteRoomRef.current !== normalizedRoom) {
      handledInviteRoomRef.current = normalizedRoom;
      params.delete('room');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
      setInvitedRoomCode(normalizedRoom);
      return;
    }

    const tabSession = getTabGameSession();
    if (appScreen === 'lobby' && socketConnected && tabSession && tabSession.status === 'in_game') {
      const elapsed = Date.now() - (tabSession.timestamp || 0);
      if (elapsed < 25 * 1000) {
        handleReconnectSession(tabSession);
      }
    }
  }, [appScreen, socketConnected]);

  // Turn Sequence Switch
  const endTurn = (rolledDoubleParam: boolean = false, fromTurnSeq?: number) => {
    if (gameOverDataRef.current) return;
    if (fromTurnSeq !== undefined && fromTurnSeq !== turnSeqRef.current) return;

    const activePlayer = playersRef.current[activePlayerIndexRef.current];
    const isTrappedInIsland = activePlayer ? activePlayer.islandTurnsLeft > 0 : false;
    const canContinueDouble = rolledDoubleParam && !isTrappedInIsland;

    if (canContinueDouble) {
      rolledDoubleRef.current = true;
      const currentSeq = ++turnSeqRef.current;
      const nextBannerNonce = ++turnBannerNonceRef.current;
      lastHandledTurnBannerNonceRef.current = nextBannerNonce;
      triggerTurnBanner(speedConfig.bannerDurationMs);

      setIsTurnBusy(false);
      setIsRolling(false);
      setIsTumbling(false);
      setActiveModal(null);

      if (activePlayer) {
        triggerBroadcast({
          category: 'turn',
          playerId: activePlayer.id,
          playerName: activePlayer.name,
          playerColor: activePlayer.color,
          isAI: activePlayer.isAI,
          title: `🎯 [${activePlayer.name}] 더블 찬스 추가 턴!`,
          detail: activePlayer.isAI ? '컴퓨터 AI가 추가 턴 주사위를 굴립니다...' : '🎲 한 번 더 주사위를 굴려 이동하세요!',
          badge: '더블 추가턴',
          badgeColor: 'amber',
        });
      }
      broadcastSyncState({ activeModal: null, turnBannerNonce: nextBannerNonce });
      return;
    }

    rolledDoubleRef.current = false;
    setDoubleCount(0);
    doubleCountRef.current = 0;
    setIsDouble(false);
    setActiveModal(null);
    setIsRolling(false);
    setIsTumbling(false);

    const currentSeq = ++turnSeqRef.current;
    const total = playersRef.current.length;
    let nextIdx = activePlayerIndexRef.current;
    for (let i = 1; i <= total; i++) {
      const candidate = (activePlayerIndexRef.current + i) % total;
      if (!playersRef.current[candidate].isBankrupt) {
        nextIdx = candidate;
        break;
      }
    }

    activePlayerIndexRef.current = nextIdx;
    setActivePlayerIndex(nextIdx);
    const nextTurnCount = turnCountRef.current + 1;
    turnCountRef.current = nextTurnCount;
    setTurnCount(nextTurnCount);

    const nextPlayer = playersRef.current[nextIdx];
    if (nextPlayer) {
      const now = Date.now();
      const hasRecentActionBroadcast = boardBroadcastRef.current &&
        boardBroadcastRef.current.category !== 'turn' &&
        boardBroadcastRef.current.category !== 'roll' &&
        (now - (lastActionBroadcastTimeRef.current || 0) < 4500);

      if (!hasRecentActionBroadcast) {
        if (nextPlayer.spaceTravelQueued) {
          triggerBroadcast({
            category: 'space_travel',
            playerId: nextPlayer.id,
            playerName: nextPlayer.name,
            playerColor: nextPlayer.color,
            isAI: nextPlayer.isAI,
            title: `🛸 [${nextPlayer.name}] 우주여행 차례입니다!`,
            detail: nextPlayer.isAI
              ? '컴퓨터 AI가 우주여행 목적지를 연산 중입니다...'
              : '🚀 [우주여행 하기] 버튼을 눌러 원하는 목적지로 워프하세요!',
            badge: '우주여행 턴',
            badgeColor: 'purple',
          });
        } else {
          triggerBroadcast({
            category: 'turn',
            playerId: nextPlayer.id,
            playerName: nextPlayer.name,
            playerColor: nextPlayer.color,
            isAI: nextPlayer.isAI,
            title: `🏁 [${nextPlayer.name}] 님의 차례입니다`,
            detail: nextPlayer.isAI
              ? '컴퓨터 AI가 주사위 굴림 및 부동산 전략을 연산 중입니다...'
              : nextPlayer.islandTurnsLeft > 0
              ? '🏝️ 무인도 조난 탈출 작전 선택이 필요합니다.'
              : '🎲 주사위 굴리기 버튼을 눌러 이동하세요!',
            badge: nextPlayer.isAI ? 'AI 턴' : nextPlayer.islandTurnsLeft > 0 ? '무인도 조난' : '플레이어 턴',
            badgeColor: nextPlayer.isAI ? 'purple' : nextPlayer.islandTurnsLeft > 0 ? 'indigo' : 'emerald',
          });
        }
      }

      const isMe = !isMultiplayerRef.current || (myPlayerIndexRef.current === nextIdx);
      if (isMe) {
        if (nextPlayer.islandTurnsLeft > 0) {
          setIsTurnBusy(true);
          registerTimer(() => {
            if (turnSeqRef.current === currentSeq) {
              setActiveModal('island');
              setIsTurnBusy(false);
              broadcastSyncState({ activeModal: 'island' });
            }
          }, speedConfig.bannerDurationMs, currentSeq);
        } else {
          setActiveModal(null);
          setIsTurnBusy(false);
        }
      } else {
        // Player ending turn is not busy
        setActiveModal(null);
        setIsTurnBusy(false);
      }
    }

    const nextBannerNonce = ++turnBannerNonceRef.current;
    lastHandledTurnBannerNonceRef.current = nextBannerNonce;
    triggerTurnBanner(speedConfig.bannerDurationMs);

    // CRITICAL: Always reset busy & rolling states for the player finishing their turn
    setIsTurnBusy(false);
    setIsRolling(false);
    setIsTumbling(false);

    broadcastSyncState({
      activePlayerIndex: nextIdx,
      turnCount: turnCountRef.current,
      turnBannerNonce: nextBannerNonce,
      activeModal: (nextPlayer && nextPlayer.islandTurnsLeft > 0) ? 'island' : null,
      activeObserverModal: (nextPlayer && nextPlayer.islandTurnsLeft > 0) ? 'island' : null,
      activeObserverDetail: (nextPlayer && nextPlayer.islandTurnsLeft > 0) ? `${nextPlayer.name}님이 무인도 탈출 작전을 선택하고 있습니다.` : '',
    });
  };

  // Check Game Over & Bankruptcy
  const checkGameOver = (playerList: Player[]) => {
    const updated = playerList.map(p => {
      if (p.money < 0 && !p.isBankrupt) {
        addLog(p.id, `🚨 ${p.name} 보유 자금 고갈로 파산 탈락했습니다!`, 'bankrupt');
        triggerBroadcast({
          category: 'bankrupt',
          playerId: p.id,
          playerName: p.name,
          playerColor: p.color,
          isAI: p.isAI,
          title: `💥 [${p.name}] 파산 탈락!`,
          detail: '자금 부족으로 모든 자산이 매각되고 게임에서 탈락했습니다.',
          badge: '파산 탈락',
          badgeColor: 'rose',
        });
        return { ...p, isBankrupt: true };
      }
      return p;
    });

    const bankruptIds = updated.filter(p => p.isBankrupt).map(p => p.id);
    if (bankruptIds.length > 0) {
      setCells(prev => {
        const nextCells: Record<number, CellState> = { ...prev };
        let modified = false;
        Object.entries(nextCells).forEach(([idStr, cell]) => {
          if (cell.owner !== null && bankruptIds.includes(cell.owner)) {
            nextCells[Number(idStr)] = {
              owner: null,
              buildings: { hasVilla: false, hasBuilding: false, hasHotel: false, isLandmark: false },
              currentToll: 0,
            };
            modified = true;
          }
        });
        if (modified) cellsRef.current = nextCells;
        return modified ? nextCells : prev;
      });
    }

    setPlayers(updated);
    playersRef.current = updated;

    const remaining = updated.filter(p => !p.isBankrupt);
    if (remaining.length === 1) {
      const winner = remaining[0];
      soundManager.playVictory();
      const result: GameOverResult = {
        winner,
        rankings: [...updated].sort((a, b) => b.totalAssets - a.totalAssets),
        reason: `👑 상대 플레이어 파산 탈락! [${winner.name}] 독점 완승!`,
      };
      setGameOverData(result);
      gameOverDataRef.current = result;
      setShowGameOverModal(true);
      setActiveModal('game_over');
      setIsTurnBusy(false);
      setIsRolling(false);
      setIsTumbling(false);
      broadcastSyncState({ gameOverData: result, activeModal: 'game_over' });
    }
  };

  // Remote Spectator Animation
  const executeRemoteRollAnimation = (
    dice: [number, number],
    isDoubleVal: boolean,
    doubleCountVal: number,
    playerIdx: number,
    isIslandEscape?: boolean
  ) => {
    setIsTurnBusy(true);
    setIsRolling(true);
    setIsTumbling(true);

    const totalTicks = speedConfig.diceRollTicks;
    const tickInterval = speedConfig.diceRollIntervalMs;
    soundManager.playDiceRoll(totalTicks * tickInterval);

    let count = 0;
    const interval = registerInterval(() => {
      setCurrentDice([
        Math.floor(Math.random() * 6) + 1,
        Math.floor(Math.random() * 6) + 1,
      ]);
      count++;
      if (count >= totalTicks) {
        window.clearInterval(interval);
        setCurrentDice(dice);
        setLastDice(dice);
        setIsTumbling(false);
        soundManager.playDiceLand();

        setIsDouble(isDoubleVal);
        setDoubleCount(doubleCountVal);

        const total = dice[0] + dice[1];
        const activeP = playersRef.current[playerIdx];

        if (isIslandEscape) {
          if (isDoubleVal) {
            soundManager.playDoubleBonus();
            if (activeP) {
              addLog(activeP.id, `🎯 [무인도 탈출] ${activeP.name} 주사위 [${dice[0]}, ${dice[1]}] 더블 성공! 즉시 탈출하여 ${total}칸 전진합니다!`, 'event');
              triggerBroadcast({
                category: 'island',
                playerId: activeP.id,
                playerName: activeP.name,
                playerColor: activeP.color,
                isAI: activeP.isAI,
                title: `🎯 [무인도 탈출] 더블 [${dice[0]}, ${dice[1]}] 성공!`,
                detail: `${activeP.name}님이 주사위 더블로 극적으로 탈출하여 ${total}칸 전진합니다!`,
                badge: `더블 탈출 (${total}칸)`,
                badgeColor: 'amber',
              }, false);
              setPlayers(prev => prev.map(p => p.id === activeP.id ? { ...p, islandTurnsLeft: 0 } : p));
              playersRef.current = playersRef.current.map(p => p.id === activeP.id ? { ...p, islandTurnsLeft: 0 } : p);
            }
            // Move token
            movePlayerStepByStep(activeP, total, turnSeqRef.current, false, true);
          } else {
            soundManager.playTollPenalty();
            setIsRolling(false);
            setIsTurnBusy(false);
            const remTurns = Math.max(0, (activeP?.islandTurnsLeft || 1) - 1);
            if (activeP) {
              addLog(activeP.id, `❌ [무인도 탈출] ${activeP.name} 주사위 [${dice[0]}, ${dice[1]}] 더블 실패! (남은 격리: ${remTurns}턴)`, 'event');
              triggerBroadcast({
                category: 'island',
                playerId: activeP.id,
                playerName: activeP.name,
                playerColor: activeP.color,
                isAI: activeP.isAI,
                title: `❌ [무인도 탈출] 더블 [${dice[0]}, ${dice[1]}] 실패`,
                detail: `${activeP.name}님이 탈출에 실패했습니다. (남은 격리: ${remTurns}턴)`,
                badge: '탈출 실패',
                badgeColor: 'rose',
              }, false);
              setPlayers(prev => prev.map(p => p.id === activeP.id ? { ...p, islandTurnsLeft: remTurns } : p));
              playersRef.current = playersRef.current.map(p => p.id === activeP.id ? { ...p, islandTurnsLeft: remTurns } : p);
            }
          }
          return;
        }

        if (isDoubleVal && doubleCountVal >= 3) {
          soundManager.playTollPenalty();
          setIsRolling(false);
          setIsTurnBusy(false);
          setDoubleCount(0);
          doubleCountRef.current = 0;
          setIsDouble(false);
          rolledDoubleRef.current = false;
          if (activeP) {
            addLog(activeP.id, `🚨 3회 연속 더블 발생! [${activeP.name}]님이 무인도로 강제 이송 조치됩니다.`, 'event');
            triggerBroadcast({
              category: 'island',
              playerId: activeP.id,
              playerName: activeP.name,
              playerColor: activeP.color,
              isAI: activeP.isAI,
              title: `🚨 3회 연속 더블! 무인도 강제 이송!`,
              detail: `${activeP.name}님이 주사위 [${dice[0]}, ${dice[1]}]로 3회 연속 더블이 나와 무인도에 3턴 동안 격리됩니다.`,
              badge: '무인도 수감',
              badgeColor: 'indigo',
            }, false);
            const nextPlayersRaw = playersRef.current.map(p =>
              p.id === activeP.id ? { ...p, pos: 10, prevPos: p.pos, islandTurnsLeft: 3, spaceTravelQueued: false } : p
            );
            const nextPlayers = updateTotalAssets(nextPlayersRaw, cellsRef.current);
            playersRef.current = nextPlayers;
            setPlayers(nextPlayers);
          }
          return;
        }

        if (activeP) {
          addLog(activeP.id, `🎲 ${activeP.name} 주사위 [${dice[0]} + ${dice[1]} = ${total}] 굴림${isDoubleVal ? ' (더블!)' : ''}`, 'roll');
          triggerBroadcast({
            category: 'roll',
            playerId: activeP.id,
            playerName: activeP.name,
            playerColor: activeP.color,
            isAI: activeP.isAI,
            title: `🎲 [${activeP.name}] 주사위 [${dice[0]} + ${dice[1]} = ${total}]${isDoubleVal ? ' 더블! 🎯' : ''}`,
            detail: `${activeP.name}님이 ${total}칸 전진합니다.`,
            badge: isDoubleVal ? `더블 찬스 (${doubleCountVal}회)` : '이동 중',
            badgeColor: isDoubleVal ? 'amber' : 'emerald',
          }, false);
        }

        // Animate token movement step by step
        movePlayerStepByStep(activeP, total, turnSeqRef.current, isDoubleVal, true);
      }
    }, tickInterval);
  };

  // Step by step token movement
  const movePlayerStepByStep = (
    player: Player,
    steps: number,
    currentTurnSeq: number,
    rolledDoubleVal: boolean,
    isRemote: boolean = false
  ) => {
    let currentStep = 0;
    let currentPosition = player.pos;
    const boardLength = BOARD_SPACES.length;

    const stepInterval = registerInterval(() => {
      if (currentTurnSeq !== turnSeqRef.current) {
        window.clearInterval(stepInterval);
        return;
      }

      currentStep++;
      const nextPos = (currentPosition + 1) % boardLength;

      // Salary pass check (39 -> 0)
      if (currentPosition === boardLength - 1 && nextPos === 0) {
        soundManager.playCashGain();
        addLog(player.id, `🚩 출발점 통과! 월급 +${SALARY_AMOUNT}만 원 지급`, 'event');
        showFloatingEffect(player.id, SALARY_AMOUNT, true, !isRemote);
        triggerBroadcast({
          category: 'salary',
          playerId: player.id,
          playerName: player.name,
          playerColor: player.color,
          isAI: player.isAI,
          title: `🚩 [출발점 통과] 월급 수령 (+${SALARY_AMOUNT}만 원)`,
          detail: `${player.name}님이 출발점을 한 바퀴 돌아 보너스 급여를 수령했습니다!`,
          badge: `월급 +${SALARY_AMOUNT}만`,
          badgeColor: 'emerald',
        }, !isRemote);
        setPlayers(prev => {
          const next = prev.map(p => p.id === player.id ? { ...p, money: p.money + SALARY_AMOUNT } : p);
          playersRef.current = next;
          return updateTotalAssets(next, cellsRef.current);
        });
      }

      currentPosition = nextPos;
      soundManager.playTilePass();

      setPlayers(prev => {
        const next = prev.map(p => p.id === player.id ? { ...p, pos: currentPosition, prevPos: (currentPosition - 1 + boardLength) % boardLength } : p);
        playersRef.current = next;
        return next;
      });

      if (currentStep >= steps) {
        window.clearInterval(stepInterval);
        setIsRolling(false);
        soundManager.playTilePass();

        const finalSpace = BOARD_SPACES[currentPosition];

        // If local active player, process tile action and trigger modals
        if (!isRemote) {
          registerTimer(() => {
            const latestPlayer = playersRef.current.find(p => p.id === player.id) || player;
            handleSpaceAction(latestPlayer, finalSpace, currentTurnSeq, rolledDoubleVal);
          }, speedConfig.arrivalPauseMs, currentTurnSeq);
        } else {
          setIsTurnBusy(false);
        }
      }
    }, speedConfig.stepIntervalMs);
  };

  // Roll Dice Trigger
  const triggerDiceRoll = () => {
    const activePlayer = playersRef.current[activePlayerIndexRef.current];
    if (!activePlayer || activePlayer.isBankrupt || isTurnBusy || isRolling || isTumbling) return;

    // In multiplayer: only active player can roll!
    if (isMultiplayer && activePlayerIndexRef.current !== myPlayerIndex) return;

    setIsTurnBusy(true);
    setIsRolling(true);
    setIsTumbling(true);

    const currentTurnSeq = turnSeqRef.current;
    const d1 = Math.floor(Math.random() * 6) + 1;
    const d2 = Math.floor(Math.random() * 6) + 1;
    const rolledDoubleVal = d1 === d2;
    const nextDoubleCount = rolledDoubleVal ? doubleCountRef.current + 1 : 0;

    const totalTicks = speedConfig.diceRollTicks;
    const tickInterval = speedConfig.diceRollIntervalMs;

    soundManager.playDiceRoll(totalTicks * tickInterval);

    // If multiplayer, broadcast dice roll immediately
    if (isMultiplayer && currentRoom) {
      const socket = getSocket();
      socket.emit('dice_rolled', {
        roomId: currentRoom.id,
        dice: [d1, d2],
        isDouble: rolledDoubleVal,
        doubleCount: nextDoubleCount,
        playerIndex: activePlayerIndexRef.current,
      });
    }

    let count = 0;
    const interval = registerInterval(() => {
      if (currentTurnSeq !== turnSeqRef.current) {
        window.clearInterval(interval);
        return;
      }

      setCurrentDice([
        Math.floor(Math.random() * 6) + 1,
        Math.floor(Math.random() * 6) + 1,
      ]);
      count++;

      if (count >= totalTicks) {
        window.clearInterval(interval);
        setCurrentDice([d1, d2]);
        setLastDice([d1, d2]);
        setIsTumbling(false);
        soundManager.playDiceLand();

        const total = d1 + d2;
        setIsDouble(rolledDoubleVal);
        rolledDoubleRef.current = rolledDoubleVal;
        setDoubleCount(nextDoubleCount);
        doubleCountRef.current = nextDoubleCount;

        if (rolledDoubleVal && nextDoubleCount >= 3) {
          soundManager.playTollPenalty();
          const penaltyNotice = `🚨 [${activePlayer.name}] 님이 3회 연속 더블([${d1}, ${d2}])로 무인도에 강제 이송되었습니다! (3턴 격리)`;
          addLog(activePlayer.id, `🚨 3회 연속 더블 발생! [${activePlayer.name}]님이 무인도로 강제 이송 조치됩니다.`, 'event');
          triggerBroadcast({
            category: 'island',
            playerId: activePlayer.id,
            playerName: activePlayer.name,
            playerColor: activePlayer.color,
            isAI: activePlayer.isAI,
            title: `🚨 3회 연속 더블! 무인도 강제 이송!`,
            detail: `${activePlayer.name}님이 주사위 [${d1}, ${d2}]로 3회 연속 더블이 나와 무인도에 3턴 동안 격리됩니다.`,
            badge: '무인도 수감',
            badgeColor: 'indigo',
          });

          const nextPlayersRaw = playersRef.current.map(p =>
            p.id === activePlayer.id ? { ...p, pos: 10, prevPos: p.pos, islandTurnsLeft: 3, spaceTravelQueued: false } : p
          );
          const nextPlayers = updateTotalAssets(nextPlayersRaw, cellsRef.current);
          playersRef.current = nextPlayers;
          setPlayers(nextPlayers);

          setIsRolling(false);
          setDoubleCount(0);
          doubleCountRef.current = 0;
          setIsDouble(false);
          rolledDoubleRef.current = false;
          setDecisionNotice(penaltyNotice);

          broadcastSyncState({
            players: nextPlayers,
            isDouble: false,
            doubleCount: 0,
            activeModal: null,
            activeObserverModal: null,
            activeObserverDetail: '',
            lastDecisionNotice: penaltyNotice,
          });

          registerTimer(() => endTurn(false, currentTurnSeq), Math.max(2200, speedConfig.modalActionDelayMs), currentTurnSeq);
          return;
        }

        if (rolledDoubleVal) {
          soundManager.playDoubleBonus();
          addLog(activePlayer.id, `🎲 ${activePlayer.name} 주사위 [${d1} + ${d2} = ${total}] 더블 굴림! (연속 ${nextDoubleCount}회)`, 'roll');
          triggerBroadcast({
            category: 'roll',
            playerId: activePlayer.id,
            playerName: activePlayer.name,
            playerColor: activePlayer.color,
            isAI: activePlayer.isAI,
            title: `🎲 주사위 [${d1} + ${d2} = ${total}] 더블! (연속 ${nextDoubleCount}회) 🎯`,
            detail: `${activePlayer.name}님이 ${total}칸 전진합니다. (더블 찬스로 한 번 더 굴림!)`,
            badge: `더블 찬스 (${nextDoubleCount}연속)`,
            badgeColor: 'amber',
          });
        } else {
          addLog(activePlayer.id, `🎲 ${activePlayer.name} 주사위 [${d1} + ${d2} = ${total}] 굴림`, 'roll');
          triggerBroadcast({
            category: 'roll',
            playerId: activePlayer.id,
            playerName: activePlayer.name,
            playerColor: activePlayer.color,
            isAI: activePlayer.isAI,
            title: `🎲 [${activePlayer.name}] 주사위 [${d1} + ${d2} = ${total}]`,
            detail: `${activePlayer.name}님이 ${total}칸 전진합니다.`,
            badge: '이동 중',
            badgeColor: 'emerald',
          });
        }

        // Animate movement
        movePlayerStepByStep(activePlayer, total, currentTurnSeq, rolledDoubleVal, false);
      }
    }, tickInterval);
  };

  // Handle Tile Action on Landing
  const handleSpaceAction = (
    player: Player,
    space: SpaceData,
    currentTurnSeq: number,
    rolledDoubleParam: boolean = false
  ) => {
    if (currentTurnSeq !== turnSeqRef.current) return;
    const validatedPlayer: Player = { ...player, pos: space.id };
    const cellState = cellsRef.current[space.id] || {
      owner: null,
      buildings: { hasVilla: false, hasBuilding: false, hasHotel: false, isLandmark: false },
      currentToll: 0,
    };

    // 1. Island
    if (space.type === 'island') {
      soundManager.playTollPenalty();
      addLog(player.id, `🏝️ ${player.name}가 무인도에 조난되었습니다! (3턴 격리)`, 'event');
      triggerBroadcast({
        category: 'island',
        playerId: player.id,
        playerName: player.name,
        playerColor: player.color,
        isAI: player.isAI,
        title: `🏝️ [무인도] 조난 도착!`,
        detail: `${player.name}님이 무인도에 갇혔습니다. 3턴 동안 탈출을 시도해야 합니다.`,
        badge: '무인도 3턴',
        badgeColor: 'indigo',
      });
      setPlayers(prev => {
        const next = prev.map(p => p.id === player.id ? { ...p, islandTurnsLeft: 3 } : p);
        playersRef.current = next;
        return updateTotalAssets(next, cellsRef.current);
      });
      rolledDoubleRef.current = false;
      setDoubleCount(0);
      doubleCountRef.current = 0;
      setIsDouble(false);
      registerTimer(() => endTurn(false, currentTurnSeq), speedConfig.modalActionDelayMs, currentTurnSeq);
      return;
    }

    // 2. Space Travel
    if (space.type === 'space') {
      soundManager.playGoldenKey();
      addLog(player.id, `🛸 ${player.name}가 우주정거장에 도착! 다음 턴 워프 이동이 예약됩니다.`, 'event');
      triggerBroadcast({
        category: 'space_travel',
        playerId: player.id,
        playerName: player.name,
        playerColor: player.color,
        isAI: player.isAI,
        title: `🛸 [우주정거장 콜롬비아] 도착!`,
        detail: '우주선 탑승 완료! 다음 턴 원하는 도시로 즉시 순간이동할 수 있습니다.',
        badge: '워프 예약',
        badgeColor: 'purple',
      });
      setPlayers(prev => {
        const next = prev.map(p => p.id === player.id ? { ...p, spaceTravelQueued: true } : p);
        playersRef.current = next;
        return updateTotalAssets(next, cellsRef.current);
      });
      rolledDoubleRef.current = false;
      registerTimer(() => endTurn(false, currentTurnSeq), speedConfig.modalActionDelayMs, currentTurnSeq);
      return;
    }

    // 3. Social Fund
    if (space.type === 'fund') {
      const currentFund = socialFundRef.current;
      if (currentFund > 0) {
        soundManager.playCashGain();
        addLog(player.id, `🏦 사회복지기금 접수처에 도착! 누적된 ${currentFund}만 원 전액을 수령합니다!`, 'event');
        triggerBroadcast({
          category: 'fund',
          playerId: player.id,
          playerName: player.name,
          playerColor: player.color,
          isAI: player.isAI,
          title: `🏦 [사회복지기금 접수처] 잭팟 수령! (+${currentFund}만 원)`,
          detail: `누적된 사회복지기금 ${currentFund}만 원 전액을 ${player.name}님이 수령했습니다!`,
          badge: `잭팟 +${currentFund}만`,
          badgeColor: 'emerald',
        });
        showFloatingEffect(player.id, currentFund, true);
        socialFundRef.current = 0;
        setSocialFund(0);
        setPlayers(prev => {
          const next = prev.map(p => p.id === player.id ? { ...p, money: p.money + currentFund } : p);
          playersRef.current = updateTotalAssets(next, cellsRef.current);
          return playersRef.current;
        });
        broadcastSyncState({ socialFund: 0 });
      } else {
        addLog(player.id, `🏦 사회복지기금 접수처에 도착했지만 누적 기금이 없습니다.`, 'event');
        triggerBroadcast({
          category: 'fund',
          playerId: player.id,
          playerName: player.name,
          playerColor: player.color,
          isAI: player.isAI,
          title: `🏦 [사회복지기금 접수처] 현재 기금 0원`,
          detail: '모금된 기금이 없어 지급받을 금액이 없습니다.',
          badge: '기금 0원',
          badgeColor: 'slate',
        });
      }
      registerTimer(() => endTurn(rolledDoubleParam, currentTurnSeq), speedConfig.modalActionDelayMs, currentTurnSeq);
      return;
    }

    // 4. Tax
    if (space.type === 'tax') {
      const latestTaxPayer = playersRef.current.find(p => p.id === player.id) || validatedPlayer;
      const taxAmount = Math.max(15, Math.floor(latestTaxPayer.totalAssets * 0.1));
      if (latestTaxPayer.money < taxAmount) {
        const debtAmount = taxAmount - latestTaxPayer.money;
        setDebtModalData({
          payer: latestTaxPayer,
          debtAmount,
          totalRequiredAmount: taxAmount,
          recipient: null,
          reasonText: `[국세청] 재산세 ${taxAmount}만 원 납부 부족`,
          rolledDouble: rolledDoubleParam,
          onSuccess: (updatedPayer) => {
            const nextFund = socialFundRef.current + taxAmount;
            socialFundRef.current = nextFund;
            setSocialFund(nextFund);
            showFloatingEffect(updatedPayer.id, taxAmount, false);
            setPlayers(prev => {
              const next = prev.map(p => p.id === updatedPayer.id ? updatedPayer : p);
              playersRef.current = updateTotalAssets(next, cellsRef.current);
              return playersRef.current;
            });
            const taxNotice = `💸 [${updatedPayer.name}] 님이 국세청 재산세 ${taxAmount}만 원을 정산 완납했습니다.`;
            addLog(updatedPayer.id, `💸 ${updatedPayer.name}가 국세청 재산세 ${taxAmount}만 원을 납부했습니다.`, 'event');
            setDecisionNotice(taxNotice);
            setActiveModal(null);
            setDebtModalData(null);
            broadcastSyncState({
              socialFund: nextFund,
              activeModal: null,
              activeObserverModal: null,
              activeObserverDetail: '',
              lastDecisionNotice: taxNotice,
            });
            registerTimer(() => endTurn(rolledDoubleParam, currentTurnSeq), Math.max(3000, speedConfig.modalActionDelayMs), currentTurnSeq);
          },
        });
        setActiveModal('debt');
        broadcastSyncState({ activeModal: 'debt' });
        return;
      }

      soundManager.playTollPenalty();
      addLog(player.id, `💸 국세청 국세 납부! 재산세 ${taxAmount}만 원을 납부했습니다.`, 'toll');
      triggerBroadcast({
        category: 'tax',
        playerId: player.id,
        playerName: player.name,
        playerColor: player.color,
        isAI: player.isAI,
        title: `💸 [국세청] 재산세 납부 (-${taxAmount}만 원)`,
        detail: `총 자산의 10%에 해당하는 세금 ${taxAmount}만 원이 사회복지기금으로 납부되었습니다.`,
        badge: `세금 -${taxAmount}만`,
        badgeColor: 'rose',
      });
      showFloatingEffect(player.id, taxAmount, false);
      const nextFund = socialFundRef.current + taxAmount;
      socialFundRef.current = nextFund;
      setSocialFund(nextFund);
      setPlayers(prev => {
        const next = prev.map(p => p.id === player.id ? { ...p, money: p.money - taxAmount } : p);
        playersRef.current = updateTotalAssets(next, cellsRef.current);
        return playersRef.current;
      });
      broadcastSyncState({ socialFund: nextFund });
      registerTimer(() => endTurn(rolledDoubleParam, currentTurnSeq), speedConfig.modalActionDelayMs, currentTurnSeq);
      return;
    }

    // 5. Golden Key
    if (space.type === 'golden_key') {
      const card = getRandomGoldenKey();
      setCurrentGoldenKey(card);
      setGoldenKeyContext({
        card,
        player: validatedPlayer,
        currentTurnSeq,
        rolledDouble: rolledDoubleParam,
      });
      soundManager.playGoldenKey();
      addLog(player.id, `🔑 황금열쇠 찬스! [${card.title}] 카드를 뽑았습니다.`, 'golden_key');
      triggerBroadcast({
        category: 'golden_key',
        playerId: player.id,
        playerName: player.name,
        playerColor: player.color,
        isAI: player.isAI,
        title: `🔑 [황금열쇠 찬스] [${card.title}]`,
        detail: card.description,
        badge: '황금열쇠',
        badgeColor: 'amber',
      });
      setActiveModal('golden_key');
      broadcastSyncState({ activeModal: 'golden_key' });
      return;
    }

    // 6. Start Tile
    if (space.type === 'start') {
      const upgradeable = getUpgradeableCities(BOARD_SPACES, cellsRef.current, player);
      if (upgradeable.length > 0) {
        soundManager.playGoldenKey();
        addLog(player.id, `🏁 출발점에 정밀 착지! 보유 도시 원격 증축 기회가 부여됩니다.`, 'event');
        setActiveModal('start_upgrade');
        broadcastSyncState({ activeModal: 'start_upgrade' });
      } else {
        addLog(player.id, `🏁 출발점에 정밀 착지! (증축 가능한 도시 없음)`, 'event');
        registerTimer(() => endTurn(rolledDoubleParam, currentTurnSeq), speedConfig.modalActionDelayMs, currentTurnSeq);
      }
      return;
    }

    // 7. City / Property Tile
    if (space.type === 'city' || space.type === 'travel') {
      // Unowned Land
      if (cellState.owner === null) {
        soundManager.playTilePass();
        setActiveModal('purchase');
        broadcastSyncState({ activeModal: 'purchase' });
        return;
      }

      // My Land
      if (cellState.owner === player.id) {
        if (!cellState.buildings.isLandmark) {
          setActiveModal('purchase');
          broadcastSyncState({ activeModal: 'purchase' });
        } else {
          addLog(player.id, `🏰 내 랜드마크 [${space.name}]에 방문했습니다.`, 'event');
          triggerBroadcast({
            category: 'purchase',
            playerId: player.id,
            playerName: player.name,
            playerColor: player.color,
            isAI: player.isAI,
            title: `🏰 [${space.name}] 내 랜드마크 방문!`,
            detail: '이미 최고 단계 랜드마크가 건설되어 더 이상 증축할 수 없습니다.',
            badge: '랜드마크 보유',
            badgeColor: 'amber',
          });
          registerTimer(() => endTurn(rolledDoubleParam, currentTurnSeq), speedConfig.modalActionDelayMs, currentTurnSeq);
        }
        return;
      }

      // Opponent Land -> Toll Payment
      const landOwner = playersRef.current.find(p => p.id === cellState.owner);
      if (landOwner && !landOwner.isBankrupt) {
        setCurrentTollData({
          space,
          owner: landOwner,
          payer: validatedPlayer,
        });
        soundManager.playTollPenalty();
        setActiveModal('toll');
        broadcastSyncState({ activeModal: 'toll' });
        return;
      }
    }

    // Default Fallback
    registerTimer(() => endTurn(rolledDoubleParam, currentTurnSeq), speedConfig.modalActionDelayMs, currentTurnSeq);
  };

  // Confirm Property Purchase / Upgrade
  const confirmPurchase = (
    buildings: { hasVilla: boolean; hasBuilding: boolean; hasHotel: boolean; isLandmark: boolean },
    cost: number,
    targetSpaceId?: number
  ) => {
    const currentSeq = turnSeqRef.current;
    const activeP = playersRef.current[activePlayerIndexRef.current];
    const space = BOARD_SPACES[targetSpaceId !== undefined ? targetSpaceId : activeP.pos];
    if (!space) return;

    soundManager.playBuildingBuild(false);
    showFloatingEffect(activeP.id, cost, false);

    const isFirstBuy = cellsRef.current[space.id]?.owner === null;
    const nextToll = calculateToll(space, buildings);

    setCells(prev => {
      const next = {
        ...prev,
        [space.id]: {
          owner: activeP.id,
          buildings,
          currentToll: nextToll,
        },
      };
      cellsRef.current = next;
      return next;
    });

    setPlayers(prev => {
      const next = prev.map(p => p.id === activeP.id ? { ...p, money: p.money - cost } : p);
      playersRef.current = next;
      return updateTotalAssets(next, cellsRef.current);
    });

    let decisionNotice = '';
    if (buildings.isLandmark) {
      soundManager.playBuildingBuild(true);
      addLog(activeP.id, `🏰 ${activeP.name}가 [${space.name}]에 최고급 랜드마크를 완성했습니다!`, 'upgrade');
      triggerBroadcast({
        category: 'landmark',
        playerId: activeP.id,
        playerName: activeP.name,
        playerColor: activeP.color,
        isAI: activeP.isAI,
        title: `👑 [${space.name}] 랜드마크 건설 완료!`,
        detail: `상대방이 인수할 수 없는 완벽한 요새가 세워졌습니다! (통행료: ${nextToll}만 원)`,
        badge: '랜드마크 완공',
        badgeColor: 'amber',
      });
      decisionNotice = `🏰 [${activeP.name}] 님이 [${space.name}]에 랜드마크를 완공했습니다! (통행료: ${nextToll}만 원)`;
    } else if (isFirstBuy) {
      addLog(activeP.id, `🏢 ${activeP.name}가 [${space.name}] 토지를 매입했습니다. (비용: ${cost}만 원)`, 'buy');
      triggerBroadcast({
        category: 'purchase',
        playerId: activeP.id,
        playerName: activeP.name,
        playerColor: activeP.color,
        isAI: activeP.isAI,
        title: `🏢 [${space.name}] 매입 완료! (-${cost}만 원)`,
        detail: `${activeP.name}님이 소유권을 획득했습니다. (통행료: ${nextToll}만 원)`,
        badge: '부동산 매입',
        badgeColor: 'emerald',
      });
      decisionNotice = `🏢 [${activeP.name}] 님이 [${space.name}] 토지를 매입했습니다! (-${cost}만 원)`;
    } else {
      addLog(activeP.id, `🏗️ ${activeP.name}가 [${space.name}] 건물을 증축했습니다. (비용: ${cost}만 원)`, 'buy');
      triggerBroadcast({
        category: 'purchase',
        playerId: activeP.id,
        playerName: activeP.name,
        playerColor: activeP.color,
        isAI: activeP.isAI,
        title: `🏗️ [${space.name}] 건물 증축 완료! (-${cost}만 원)`,
        detail: `통행료가 ${nextToll}만 원으로 인상되었습니다.`,
        badge: '건물 증축',
        badgeColor: 'teal',
      });
      decisionNotice = `🏗️ [${activeP.name}] 님이 [${space.name}] 건물을 증축했습니다! (-${cost}만 원)`;
    }

    setActiveModal(null);
    setDecisionNotice(decisionNotice);
    broadcastSyncState({ activeModal: null, activeObserverModal: null, activeObserverDetail: '', lastDecisionNotice: decisionNotice });
    registerTimer(() => endTurn(isDouble, currentSeq), Math.max(3000, speedConfig.modalActionDelayMs), currentSeq);
  };

  // Pay Toll
  const executePayToll = (space: SpaceData, owner: Player, payer: Player, toll: number) => {
    const currentSeq = turnSeqRef.current;
    if (payer.money < toll) {
      // Need emergency liquidation or bankruptcy
      const debtAmount = toll - payer.money;
      setDebtModalData({
        payer,
        debtAmount,
        totalRequiredAmount: toll,
        recipient: owner,
        reasonText: `[${space.name}] 통행료 ${toll}만 원 지불 부족`,
        rolledDouble: isDouble,
        onSuccess: (updatedPayer, updatedOwner) => {
          setPlayers(prev => {
            const next = prev.map(p => {
              if (p.id === updatedPayer.id) return updatedPayer;
              if (updatedOwner && p.id === updatedOwner.id) return updatedOwner;
              return p;
            });
            playersRef.current = updateTotalAssets(next, cellsRef.current);
            return playersRef.current;
          });
          showFloatingEffect(updatedPayer.id, toll, false);
          showFloatingEffect(owner.id, toll, true);
          const tollNotice = `💸 [${updatedPayer.name}] 님이 [${space.name}] 통행료 ${toll}만 원을 정산하고 위기를 모면했습니다.`;
          setDecisionNotice(tollNotice);
          setActiveModal(null);
          setDebtModalData(null);
          broadcastSyncState({ activeModal: null, activeObserverModal: null, activeObserverDetail: '', lastDecisionNotice: tollNotice });
          registerTimer(() => endTurn(isDouble, currentSeq), Math.max(3000, speedConfig.modalActionDelayMs), currentSeq);
        },
      });
      setActiveModal('debt');
      broadcastSyncState({ activeModal: 'debt' });
      return;
    }

    // Normal toll deduction
    soundManager.playTollPenalty();
    showFloatingEffect(payer.id, toll, false);
    showFloatingEffect(owner.id, toll, true);

    setPlayers(prev => {
      const next = prev.map(p => {
        if (p.id === payer.id) return { ...p, money: p.money - toll };
        if (p.id === owner.id) return { ...p, money: p.money + toll };
        return p;
      });
      playersRef.current = next;
      return updateTotalAssets(next, cellsRef.current);
    });

    const tollNotice = `💸 [${payer.name}] 님이 [${space.name}] 통행료 ${toll}만 원을 [${owner.name}]에게 지불했습니다.`;
    addLog(payer.id, `💸 ${payer.name}가 [${space.name}] 통행료 ${toll}만 원을 [${owner.name}]에게 지불했습니다.`, 'toll');
    triggerBroadcast({
      category: 'toll',
      playerId: payer.id,
      playerName: payer.name,
      playerColor: payer.color,
      isAI: payer.isAI,
      title: `💸 [${space.name}] 통행료 ${toll}만 원 지불`,
      detail: `${payer.name} → ${owner.name} (통행료 정산 완료)`,
      badge: '통행료 지불',
      badgeColor: 'rose',
    });

    setActiveModal(null);
    setDecisionNotice(tollNotice);
    broadcastSyncState({ activeModal: null, activeObserverModal: null, activeObserverDetail: '', lastDecisionNotice: tollNotice });
    registerTimer(() => endTurn(isDouble, currentSeq), Math.max(3000, speedConfig.modalActionDelayMs), currentSeq);
  };

  // Hostile Takeover (인수)
  const executeTakeover = (
    space: SpaceData,
    owner: Player,
    payer: Player,
    toll: number,
    takeoverCost: number
  ) => {
    const currentSeq = turnSeqRef.current;
    const totalRequired = toll + takeoverCost;

    if (payer.money < totalRequired) {
      alert('인수 자금이 부족합니다.');
      return;
    }

    soundManager.playBuildingBuild(false);
    showFloatingEffect(payer.id, totalRequired, false);
    showFloatingEffect(owner.id, totalRequired, true);

    const cellState = cellsRef.current[space.id];
    const buildings = cellState?.buildings || { hasVilla: false, hasBuilding: false, hasHotel: false, isLandmark: false };
    const nextToll = calculateToll(space, buildings);

    setCells(prev => {
      const next = {
        ...prev,
        [space.id]: {
          owner: payer.id,
          buildings,
          currentToll: nextToll,
        },
      };
      cellsRef.current = next;
      return next;
    });

    setPlayers(prev => {
      const next = prev.map(p => {
        if (p.id === payer.id) return { ...p, money: p.money - totalRequired };
        if (p.id === owner.id) return { ...p, money: p.money + totalRequired };
        return p;
      });
      playersRef.current = next;
      return updateTotalAssets(next, cellsRef.current);
    });

    const takeoverNotice = `🔥 [${payer.name}] 님이 [${owner.name}]의 [${space.name}]을 전격 인수했습니다! (-${takeoverCost}만 원)`;
    addLog(payer.id, `🔥 ${payer.name}가 [${owner.name}]의 [${space.name}]을 전격 인수했습니다! (비용: ${takeoverCost}만 원)`, 'buy');
    triggerBroadcast({
      category: 'purchase',
      playerId: payer.id,
      playerName: payer.name,
      playerColor: payer.color,
      isAI: payer.isAI,
      title: `🔥 [${space.name}] 적대적 인수 성공!`,
      detail: `${payer.name}님이 통행료 및 2배 인수비용을 치르고 소유권을 가로챘습니다!`,
      badge: '도시 전격인수',
      badgeColor: 'amber',
    });

    setActiveModal(null);
    setDecisionNotice(takeoverNotice);
    broadcastSyncState({ activeModal: null, activeObserverModal: null, activeObserverDetail: '', lastDecisionNotice: takeoverNotice });
    registerTimer(() => endTurn(isDouble, currentSeq), Math.max(3000, speedConfig.modalActionDelayMs), currentSeq);
  };

  // Free pass card usage
  const handleUseFreePass = (space: SpaceData, owner: Player, payer: Player) => {
    const currentSeq = turnSeqRef.current;
    soundManager.playGoldenKey();
    const freePassNotice = `🎟️ [${payer.name}] 님이 무료 통과권을 사용하여 [${space.name}] 통행료를 전액 면제받았습니다!`;
    addLog(payer.id, `🎟️ ${payer.name}가 무료 통과권을 사용하여 [${space.name}] 통행료를 전액 면제받았습니다!`, 'event');
    triggerBroadcast({
      category: 'pass',
      playerId: payer.id,
      playerName: payer.name,
      playerColor: payer.color,
      isAI: payer.isAI,
      title: `🎟️ [무료 통과권 사용] 통행료 면제!`,
      detail: `${payer.name}님이 황금열쇠 무료 패스권으로 위기를 모면했습니다.`,
      badge: '통행료 면제',
      badgeColor: 'emerald',
    });

    setPlayers(prev => {
      const next = prev.map(p => p.id === payer.id ? { ...p, freePassCards: Math.max(0, p.freePassCards - 1) } : p);
      playersRef.current = next;
      return updateTotalAssets(next, cellsRef.current);
    });

    setActiveModal(null);
    setDecisionNotice(freePassNotice);
    broadcastSyncState({ activeModal: null, activeObserverModal: null, activeObserverDetail: '', lastDecisionNotice: freePassNotice });
    registerTimer(() => endTurn(isDouble, currentSeq), Math.max(3000, speedConfig.modalActionDelayMs), currentSeq);
  };

  // Handle confirming force sell land (Golden Key #15)
  const handleConfirmForceSellLand = (
    spaceId: number,
    refundAmount: number,
    playerOverride?: Player,
    currentTurnSeq?: number,
    rolledDoubleOverride?: boolean
  ) => {
    const seq = currentTurnSeq ?? turnSeqRef.current;
    const player = playerOverride || playersRef.current[activePlayerIndexRef.current];
    const space = BOARD_SPACES[spaceId];
    if (!player || !space) return;

    const shouldKeepDouble = rolledDoubleOverride !== undefined ? rolledDoubleOverride : goldenKeyRolledDoubleRef.current;
    soundManager.playCashGain();
    showFloatingEffect(player.id, refundAmount, true);

    const nextCells: Record<number, CellState> = {
      ...cellsRef.current,
      [spaceId]: {
        owner: null,
        buildings: { hasVilla: false, hasBuilding: false, hasHotel: false, isLandmark: false },
        currentToll: 0,
      },
    };
    cellsRef.current = nextCells;
    setCells(nextCells);

    const nextPlayersRaw = playersRef.current.map(p =>
      p.id === player.id ? { ...p, money: p.money + refundAmount } : p
    );
    const nextPlayers = updateTotalAssets(nextPlayersRaw, nextCells);
    playersRef.current = nextPlayers;
    setPlayers(nextPlayers);

    const notice = `🏚️ [${player.name}] 님이 황금열쇠 강제 매각으로 [${space.name}] 토지를 매각하여 +${refundAmount}만 원을 환급받았습니다.`;
    addLog(player.id, `🏚️ ${player.name}가 [${space.name}] 토지를 강제 매각하여 +${refundAmount}만 원을 환급받았습니다.`, 'golden_key');
    triggerBroadcast({
      category: 'golden_key',
      playerId: player.id,
      playerName: player.name,
      playerColor: player.color,
      isAI: player.isAI,
      title: `🏚️ [소유 토지 강제 매각] [${space.name}] (+${refundAmount}만)`,
      detail: `${player.name}님이 [${space.name}] 토지를 은행에 매각하고 ${refundAmount}만 원을 환급받았습니다.`,
      badge: `매각 +${refundAmount}만`,
      badgeColor: 'amber',
    });

    setActiveModal(null);
    setDecisionNotice(notice);
    broadcastSyncState({
      cells: nextCells,
      players: nextPlayers,
      activeModal: null,
      activeObserverModal: null,
      activeObserverDetail: '',
      lastDecisionNotice: notice,
    });
    registerTimer(() => endTurn(shouldKeepDouble, seq), Math.max(3000, speedConfig.modalActionDelayMs), seq);
  };

  // Handle confirming force sell building (Golden Key #16)
  const handleConfirmForceSellBuilding = (
    spaceId: number,
    buildingType: ForceSellTargetBuilding,
    refundAmount: number,
    playerOverride?: Player,
    currentTurnSeq?: number,
    rolledDoubleOverride?: boolean
  ) => {
    const seq = currentTurnSeq ?? turnSeqRef.current;
    const player = playerOverride || playersRef.current[activePlayerIndexRef.current];
    const space = BOARD_SPACES[spaceId];
    const cell = cellsRef.current[spaceId];
    if (!player || !space || !cell) return;

    const shouldKeepDouble = rolledDoubleOverride !== undefined ? rolledDoubleOverride : goldenKeyRolledDoubleRef.current;
    soundManager.playCashGain();
    showFloatingEffect(player.id, refundAmount, true);

    const updatedBuildings = { ...cell.buildings };
    let bName = '건물';
    if (buildingType === 'landmark') {
      updatedBuildings.isLandmark = false;
      bName = '👑 랜드마크';
    } else if (buildingType === 'hotel') {
      updatedBuildings.hasHotel = false;
      bName = '🏨 호텔';
    } else if (buildingType === 'building') {
      updatedBuildings.hasBuilding = false;
      bName = '🏢 빌딩';
    } else if (buildingType === 'villa') {
      updatedBuildings.hasVilla = false;
      bName = '🏡 별장';
    }

    const calculatedToll = calculateToll(space, updatedBuildings);
    const nextCells: Record<number, CellState> = {
      ...cellsRef.current,
      [spaceId]: {
        ...cell,
        buildings: updatedBuildings,
        currentToll: calculatedToll,
      },
    };
    cellsRef.current = nextCells;
    setCells(nextCells);

    const nextPlayersRaw = playersRef.current.map(p =>
      p.id === player.id ? { ...p, money: p.money + refundAmount } : p
    );
    const nextPlayers = updateTotalAssets(nextPlayersRaw, nextCells);
    playersRef.current = nextPlayers;
    setPlayers(nextPlayers);

    const notice = `🏗️ [${player.name}] 님이 황금열쇠 강제 철거로 [${space.name}]의 ${bName}을(를) 매각하여 +${refundAmount}만 원을 환급받았습니다.`;
    addLog(player.id, `🏗️ ${player.name}가 [${space.name}]의 ${bName}을(를) 강제 철거 매각하여 +${refundAmount}만 원을 환급받았습니다.`, 'golden_key');
    triggerBroadcast({
      category: 'golden_key',
      playerId: player.id,
      playerName: player.name,
      playerColor: player.color,
      isAI: player.isAI,
      title: `🏗️ [건물 강제 매각] [${space.name}] ${bName} 철거 (+${refundAmount}만)`,
      detail: `${player.name}님이 건물을 매각하여 환급을 받았습니다. (새 통행료: ${calculatedToll}만 원)`,
      badge: `철거 +${refundAmount}만`,
      badgeColor: 'amber',
    });

    setActiveModal(null);
    setDecisionNotice(notice);
    broadcastSyncState({
      cells: nextCells,
      players: nextPlayers,
      activeModal: null,
      activeObserverModal: null,
      activeObserverDetail: '',
      lastDecisionNotice: notice,
    });
    registerTimer(() => endTurn(shouldKeepDouble, seq), Math.max(3000, speedConfig.modalActionDelayMs), seq);
  };

  // Golden Key Payment / Donation Helper with Debt Resolution Support
  const executeGoldenKeyPayment = (
    payer: Player,
    amount: number,
    isDonation: boolean,
    card: GoldenKeyCard,
    currentTurnSeq: number,
    rolledDouble: boolean
  ) => {
    const labelPrefix = isDonation ? '기부' : '납부';
    if (payer.money >= amount) {
      soundManager.playTollPenalty();
      showFloatingEffect(payer.id, amount, false);
      const nextFund = socialFundRef.current + amount;
      socialFundRef.current = nextFund;
      setSocialFund(nextFund);

      const nextPlayersRaw = playersRef.current.map(p =>
        p.id === payer.id ? { ...p, money: p.money - amount } : p
      );
      const nextPlayers = updateTotalAssets(nextPlayersRaw, cellsRef.current);
      playersRef.current = nextPlayers;
      setPlayers(nextPlayers);

      addLog(payer.id, `${isDonation ? '💖' : '⚠️'} 황금열쇠 [${card.title}]: -${amount}만 원 ${labelPrefix} (사회복지기금 적립)`, 'golden_key');
      triggerBroadcast({
        category: 'golden_key',
        playerId: payer.id,
        playerName: payer.name,
        playerColor: payer.color,
        isAI: payer.isAI,
        title: `${isDonation ? '💖' : '⚠️'} 황금열쇠 [${card.title}] (-${amount}만 원)`,
        detail: `${payer.name}님이 사회복지기금으로 ${amount}만 원을 ${isDonation ? '후원' : '납부'}했습니다.`,
        badge: isDonation ? '황금열쇠 기부' : '황금열쇠 납부',
        badgeColor: isDonation ? 'amber' : 'rose',
      });
      const notice = `${isDonation ? '💖' : '⚠️'} [${payer.name}] 님이 황금열쇠 [${card.title}]로 ${amount}만 원을 사회복지기금에 ${isDonation ? '후원' : '납부'}했습니다.`;
      setDecisionNotice(notice);
      broadcastSyncState({
        players: nextPlayers,
        socialFund: nextFund,
        activeModal: null,
        activeObserverModal: null,
        activeObserverDetail: '',
        lastDecisionNotice: notice,
      });
      registerTimer(() => endTurn(rolledDouble, currentTurnSeq), Math.max(3000, speedConfig.modalActionDelayMs), currentTurnSeq);
      return;
    }

    // Insufficient cash -> EmergencyDebtModal (for human) or auto-bankruptcy/loan (for AI)
    const debtAmount = amount - payer.money;
    if (payer.isAI) {
      if ((payer.debt || 0) === 0) {
        const nextFund = socialFundRef.current + amount;
        socialFundRef.current = nextFund;
        setSocialFund(nextFund);
        const nextPlayersRaw = playersRef.current.map(p =>
          p.id === payer.id ? { ...p, money: 0, debt: (p.debt || 0) + debtAmount, hasUsedLoan: true } : p
        );
        const nextPlayers = updateTotalAssets(nextPlayersRaw, cellsRef.current);
        playersRef.current = nextPlayers;
        setPlayers(nextPlayers);
        showFloatingEffect(payer.id, amount, false);
        addLog(payer.id, `💳 ${payer.name}가 긴급 대출로 [${card.title}] ${amount}만 원을 완납했습니다.`, 'golden_key');
        const notice = `💳 [${payer.name}] 님이 긴급 대출로 황금열쇠 [${card.title}] ${amount}만 원을 납부했습니다.`;
        setDecisionNotice(notice);
        broadcastSyncState({ players: nextPlayers, socialFund: nextFund, activeModal: null, lastDecisionNotice: notice });
        registerTimer(() => endTurn(rolledDouble, currentTurnSeq), Math.max(3000, speedConfig.modalActionDelayMs), currentTurnSeq);
      } else {
        const bankruptList = playersRef.current.map(p => p.id === payer.id ? { ...p, money: -1 } : p);
        checkGameOver(bankruptList);
      }
      return;
    }

    setDebtModalData({
      payer,
      debtAmount,
      totalRequiredAmount: amount,
      recipient: null,
      reasonText: `황금열쇠 [${card.title}] ${amount}만 원 ${labelPrefix} 부족`,
      rolledDouble,
      onSuccess: (updatedPayer) => {
        const nextFund = socialFundRef.current + amount;
        socialFundRef.current = nextFund;
        setSocialFund(nextFund);
        showFloatingEffect(updatedPayer.id, amount, false);
        const nextPlayersRaw = playersRef.current.map(p =>
          p.id === updatedPayer.id ? updatedPayer : p
        );
        const nextPlayers = updateTotalAssets(nextPlayersRaw, cellsRef.current);
        playersRef.current = nextPlayers;
        setPlayers(nextPlayers);

        const notice = `💸 [${updatedPayer.name}] 님이 구제 조치를 통해 황금열쇠 [${card.title}] ${amount}만 원을 완납했습니다.`;
        addLog(updatedPayer.id, `💸 ${updatedPayer.name}가 [${card.title}] ${amount}만 원을 완납했습니다. (사회복지기금 적립)`, 'golden_key');
        setDecisionNotice(notice);
        setActiveModal(null);
        setDebtModalData(null);
        broadcastSyncState({
          cells: cellsRef.current,
          players: nextPlayers,
          socialFund: nextFund,
          activeModal: null,
          activeObserverModal: null,
          activeObserverDetail: '',
          lastDecisionNotice: notice,
        });
        registerTimer(() => endTurn(rolledDouble, currentTurnSeq), Math.max(3000, speedConfig.modalActionDelayMs), currentTurnSeq);
      },
    });
    setActiveModal('debt');
    broadcastSyncState({ activeModal: 'debt' });
  };

  // Apply Golden Key Card
  const applyGoldenKey = () => {
    if (!goldenKeyContext) return;
    const { card, player, currentTurnSeq, rolledDouble } = goldenKeyContext;
    const latestPlayer = playersRef.current.find(p => p.id === player.id) || player;
    goldenKeyRolledDoubleRef.current = rolledDouble;
    setActiveModal(null);

    let decisionNotice = '';

    // Apply card logic
    if (card.type === 'money_gain' && card.amount) {
      soundManager.playCashGain();
      showFloatingEffect(latestPlayer.id, card.amount, true);
      const nextPlayersRaw = playersRef.current.map(p =>
        p.id === latestPlayer.id ? { ...p, money: p.money + card.amount! } : p
      );
      const nextPlayers = updateTotalAssets(nextPlayersRaw, cellsRef.current);
      playersRef.current = nextPlayers;
      setPlayers(nextPlayers);

      addLog(latestPlayer.id, `✨ 황금열쇠 [${card.title}]: +${card.amount}만 원 획득`, 'golden_key');
      triggerBroadcast({
        category: 'golden_key',
        playerId: latestPlayer.id,
        playerName: latestPlayer.name,
        playerColor: latestPlayer.color,
        isAI: latestPlayer.isAI,
        title: `✨ 황금열쇠 [${card.title}] 당첨! (+${card.amount}만 원)`,
        detail: `${latestPlayer.name}님이 행운의 지원금 +${card.amount}만 원을 수령했습니다!`,
        badge: '황금열쇠 상금',
        badgeColor: 'amber',
      });
      decisionNotice = `✨ [${latestPlayer.name}] 님이 황금열쇠 [${card.title}] 당첨으로 +${card.amount}만 원을 획득했습니다!`;
      setDecisionNotice(decisionNotice);
      broadcastSyncState({ players: nextPlayers, activeModal: null, activeObserverModal: null, activeObserverDetail: '', lastDecisionNotice: decisionNotice });
      registerTimer(() => endTurn(rolledDouble, currentTurnSeq), Math.max(3000, speedConfig.modalActionDelayMs), currentTurnSeq);
    } else if (card.type === 'money_loss') {
      executeGoldenKeyPayment(latestPlayer, card.amount ?? 20, false, card, currentTurnSeq, rolledDouble);
    } else if (card.type === 'donation') {
      executeGoldenKeyPayment(latestPlayer, card.amount ?? 15, true, card, currentTurnSeq, rolledDouble);
    } else if (card.type === 'jackpot') {
      const pot = socialFundRef.current;
      if (pot > 0) {
        soundManager.playCashGain();
        socialFundRef.current = 0;
        setSocialFund(0);
        showFloatingEffect(latestPlayer.id, pot, true);
        const nextPlayersRaw = playersRef.current.map(p =>
          p.id === latestPlayer.id ? { ...p, money: p.money + pot } : p
        );
        const nextPlayers = updateTotalAssets(nextPlayersRaw, cellsRef.current);
        playersRef.current = nextPlayers;
        setPlayers(nextPlayers);

        addLog(latestPlayer.id, `🏦 황금열쇠 [${card.title}]: 누적 사회복지기금 +${pot}만 원 전액 수령!`, 'golden_key');
        triggerBroadcast({
          category: 'golden_key',
          playerId: latestPlayer.id,
          playerName: latestPlayer.name,
          playerColor: latestPlayer.color,
          isAI: latestPlayer.isAI,
          title: `🏦 사회복지기금 대박 수령! (+${pot}만 원)`,
          detail: `${latestPlayer.name}님이 누적된 사회복지기금 ${pot}만 원 전액을 수령했습니다!`,
          badge: `대박 +${pot}만`,
          badgeColor: 'emerald',
        });
        decisionNotice = `🏦 [${latestPlayer.name}] 님이 황금열쇠 [${card.title}]로 사회복지기금 +${pot}만 원 전액을 수령했습니다!`;
      } else {
        addLog(latestPlayer.id, `🏦 황금열쇠 [${card.title}]: 현재 누적된 사회복지기금이 0만 원입니다.`, 'golden_key');
        triggerBroadcast({
          category: 'golden_key',
          playerId: latestPlayer.id,
          playerName: latestPlayer.name,
          playerColor: latestPlayer.color,
          isAI: latestPlayer.isAI,
          title: `🏦 [${card.title}] 누적 기금 0원`,
          detail: '현재 적립된 사회복지기금이 없어 지급받을 금액이 없습니다.',
          badge: '기금 0원',
          badgeColor: 'slate',
        });
        decisionNotice = `🏦 [${latestPlayer.name}] 님이 사회복지기금 전액 수령 카드를 뽑았으나 누적 기금이 0원입니다.`;
      }
      setDecisionNotice(decisionNotice);
      broadcastSyncState({
        players: playersRef.current,
        socialFund: socialFundRef.current,
        activeModal: null,
        activeObserverModal: null,
        activeObserverDetail: '',
        lastDecisionNotice: decisionNotice,
      });
      registerTimer(() => endTurn(rolledDouble, currentTurnSeq), Math.max(3000, speedConfig.modalActionDelayMs), currentTurnSeq);
    } else if (card.type === 'free_pass_card' || (card.type as string) === 'free_pass') {
      soundManager.playGoldenKey();
      const nextCount = (latestPlayer.freePassCards || 0) + 1;
      const nextPlayers = playersRef.current.map(p =>
        p.id === latestPlayer.id ? { ...p, freePassCards: nextCount } : p
      );
      playersRef.current = nextPlayers;
      setPlayers(nextPlayers);

      addLog(latestPlayer.id, `🎫 황금열쇠 [${card.title}]: 상대 땅 1회 무료 통과권 획득! (보유: ${nextCount}장)`, 'golden_key');
      triggerBroadcast({
        category: 'golden_key',
        playerId: latestPlayer.id,
        playerName: latestPlayer.name,
        playerColor: latestPlayer.color,
        isAI: latestPlayer.isAI,
        title: `🎫 황금열쇠 [${card.title}] 획득!`,
        detail: `${latestPlayer.name}님이 상대방 토지 1회 무료 통과권을 인벤토리에 보관했습니다!`,
        badge: '무료 통과권 +1',
        badgeColor: 'purple',
      });
      decisionNotice = `🎫 [${latestPlayer.name}] 님이 황금열쇠 [${card.title}] 무료 통과권을 획득했습니다! (보유: ${nextCount}장)`;
      setDecisionNotice(decisionNotice);
      broadcastSyncState({ players: nextPlayers, activeModal: null, activeObserverModal: null, activeObserverDetail: '', lastDecisionNotice: decisionNotice });
      registerTimer(() => endTurn(rolledDouble, currentTurnSeq), Math.max(3000, speedConfig.modalActionDelayMs), currentTurnSeq);
    } else if (card.type === 'escape_card') {
      soundManager.playGoldenKey();
      const nextCount = (latestPlayer.hasIslandEscapeCard || 0) + 1;
      const nextPlayers = playersRef.current.map(p =>
        p.id === latestPlayer.id ? { ...p, hasIslandEscapeCard: nextCount } : p
      );
      playersRef.current = nextPlayers;
      setPlayers(nextPlayers);

      addLog(latestPlayer.id, `🛶 황금열쇠 [${card.title}]: 무인도 탈출권 획득! (보유: ${nextCount}장)`, 'golden_key');
      triggerBroadcast({
        category: 'golden_key',
        playerId: latestPlayer.id,
        playerName: latestPlayer.name,
        playerColor: latestPlayer.color,
        isAI: latestPlayer.isAI,
        title: `🛶 황금열쇠 [${card.title}] 획득!`,
        detail: `${latestPlayer.name}님이 무인도 탈출권을 인벤토리에 보관했습니다!`,
        badge: '무인도 탈출권 +1',
        badgeColor: 'purple',
      });
      decisionNotice = `🛶 [${latestPlayer.name}] 님이 황금열쇠 [${card.title}] 무인도 탈출권을 획득했습니다! (보유: ${nextCount}장)`;
      setDecisionNotice(decisionNotice);
      broadcastSyncState({ players: nextPlayers, activeModal: null, activeObserverModal: null, activeObserverDetail: '', lastDecisionNotice: decisionNotice });
      registerTimer(() => endTurn(rolledDouble, currentTurnSeq), Math.max(3000, speedConfig.modalActionDelayMs), currentTurnSeq);
    } else if (card.type === 'force_sell_land') {
      const ownedLands = BOARD_SPACES.filter(s => cellsRef.current[s.id]?.owner === latestPlayer.id);
      if (ownedLands.length === 0) {
        addLog(latestPlayer.id, `🏚️ ${latestPlayer.name}는 소유한 땅이 없어 [소유 토지 강제 매각]이 패스되었습니다.`, 'golden_key');
        triggerBroadcast({
          category: 'golden_key',
          playerId: latestPlayer.id,
          playerName: latestPlayer.name,
          playerColor: latestPlayer.color,
          isAI: latestPlayer.isAI,
          title: `🏚️ [소유 토지 강제 매각] 소유 땅 없음 (패스)`,
          detail: `${latestPlayer.name}님이 소유한 토지가 없어 매각 없이 지나갑니다.`,
          badge: '매각 패스',
          badgeColor: 'slate',
        });
        decisionNotice = `🏚️ [${latestPlayer.name}] 님이 소유한 토지가 없어 [소유 토지 강제 매각]이 패스되었습니다.`;
        setDecisionNotice(decisionNotice);
        broadcastSyncState({ activeModal: null, activeObserverModal: null, activeObserverDetail: '', lastDecisionNotice: decisionNotice });
        registerTimer(() => endTurn(rolledDouble, currentTurnSeq), Math.max(3000, speedConfig.modalActionDelayMs), currentTurnSeq);
      } else if (latestPlayer.isAI) {
        const targetLand = [...ownedLands].sort((a, b) => {
          const valA = calculateSpaceValue(a, cellsRef.current[a.id]?.buildings || { hasVilla: false, hasBuilding: false, hasHotel: false, isLandmark: false });
          const valB = calculateSpaceValue(b, cellsRef.current[b.id]?.buildings || { hasVilla: false, hasBuilding: false, hasHotel: false, isLandmark: false });
          return valA - valB;
        })[0];
        const refund = calculateSpaceValue(targetLand, cellsRef.current[targetLand.id]?.buildings || { hasVilla: false, hasBuilding: false, hasHotel: false, isLandmark: false });
        handleConfirmForceSellLand(targetLand.id, refund, latestPlayer, currentTurnSeq, rolledDouble);
      } else {
        setActiveModal('force_sell_land');
        broadcastSyncState({ activeModal: 'force_sell_land' });
      }
    } else if (card.type === 'force_sell_building') {
      const landsWithBuildings = BOARD_SPACES.filter(s => {
        const c = cellsRef.current[s.id];
        return c?.owner === latestPlayer.id && (c.buildings.hasVilla || c.buildings.hasBuilding || c.buildings.hasHotel || c.buildings.isLandmark);
      });
      if (landsWithBuildings.length === 0) {
        addLog(latestPlayer.id, `🏗️ ${latestPlayer.name}는 소유한 건물이 없어 [소유 건물 강제 철거 매각]이 패스되었습니다.`, 'golden_key');
        triggerBroadcast({
          category: 'golden_key',
          playerId: latestPlayer.id,
          playerName: latestPlayer.name,
          playerColor: latestPlayer.color,
          isAI: latestPlayer.isAI,
          title: `🏗️ [소유 건물 강제 매각] 소유 건물 없음 (패스)`,
          detail: `${latestPlayer.name}님이 소유한 건물이 없어 철거 없이 지나갑니다.`,
          badge: '철거 패스',
          badgeColor: 'slate',
        });
        decisionNotice = `🏗️ [${latestPlayer.name}] 님이 소유한 건물이 없어 [소유 건물 강제 철거 매각]이 패스되었습니다.`;
        setDecisionNotice(decisionNotice);
        broadcastSyncState({ activeModal: null, activeObserverModal: null, activeObserverDetail: '', lastDecisionNotice: decisionNotice });
        registerTimer(() => endTurn(rolledDouble, currentTurnSeq), Math.max(3000, speedConfig.modalActionDelayMs), currentTurnSeq);
      } else if (latestPlayer.isAI) {
        const targetSpace = landsWithBuildings[0];
        const cell = cellsRef.current[targetSpace.id];
        let bType: ForceSellTargetBuilding = 'villa';
        let refund = targetSpace.villaPrice || Math.round((targetSpace.price || 0) * 0.5);
        if (cell.buildings.isLandmark) {
          bType = 'landmark';
          refund = targetSpace.landmarkPrice || Math.round((targetSpace.price || 0) * 1.5);
        } else if (cell.buildings.hasVilla) {
          bType = 'villa';
          refund = targetSpace.villaPrice || Math.round((targetSpace.price || 0) * 0.5);
        } else if (cell.buildings.hasBuilding) {
          bType = 'building';
          refund = targetSpace.buildingPrice || (targetSpace.price || 0);
        } else if (cell.buildings.hasHotel) {
          bType = 'hotel';
          refund = targetSpace.hotelPrice || Math.round((targetSpace.price || 0) * 1.5);
        }
        handleConfirmForceSellBuilding(targetSpace.id, bType, refund, latestPlayer, currentTurnSeq, rolledDouble);
      } else {
        setActiveModal('force_sell_building');
        broadcastSyncState({ activeModal: 'force_sell_building' });
      }
    } else if (card.type === 'move_start') {
      const bonus = card.amount ?? 30;
      soundManager.playCashGain();
      showFloatingEffect(latestPlayer.id, bonus, true);
      const nextPlayersRaw = playersRef.current.map(p =>
        p.id === latestPlayer.id ? { ...p, money: p.money + bonus } : p
      );
      const nextPlayers = updateTotalAssets(nextPlayersRaw, cellsRef.current);
      playersRef.current = nextPlayers;
      setPlayers(nextPlayers);

      addLog(latestPlayer.id, `🚀 황금열쇠 [${card.title}]: 출발점으로 즉시 이동 및 보너스 월급 +${bonus}만 원 지급!`, 'golden_key');
      decisionNotice = `🚀 [${latestPlayer.name}] 님이 황금열쇠 [${card.title}]로 출발점으로 이동하여 보너스 +${bonus}만 원을 받았습니다!`;
      setDecisionNotice(decisionNotice);
      warpToDestination(card.targetPos ?? 0, rolledDouble, {
        title: `🚀 [출발점으로 직행] 보너스 +${bonus}만 원!`,
        detail: `${latestPlayer.name}님이 보너스 월급 +${bonus}만 원을 받고 출발점으로 즉시 이동했습니다!`,
        badge: `월급 +${bonus}만`,
        badgeColor: 'emerald',
        lastDecisionNotice: decisionNotice,
      });
    } else if (card.type === 'move_island') {
      const targetIslandPos = card.targetPos ?? 10;
      soundManager.playTollPenalty();
      setDoubleCount(0);
      doubleCountRef.current = 0;
      setIsDouble(false);
      rolledDoubleRef.current = false;

      const nextPlayersRaw = playersRef.current.map(p =>
        p.id === latestPlayer.id
          ? { ...p, pos: targetIslandPos, prevPos: latestPlayer.pos, islandTurnsLeft: 3, spaceTravelQueued: false }
          : p
      );
      const nextPlayers = updateTotalAssets(nextPlayersRaw, cellsRef.current);
      playersRef.current = nextPlayers;
      setPlayers(nextPlayers);

      addLog(latestPlayer.id, `⛈️ 황금열쇠 [${card.title}]: 무인도로 강제 이송되었습니다! (3턴 격리)`, 'golden_key');
      triggerBroadcast({
        category: 'island',
        playerId: latestPlayer.id,
        playerName: latestPlayer.name,
        playerColor: latestPlayer.color,
        isAI: latestPlayer.isAI,
        title: `⛈️ 폭풍우 발생! 무인도로 강제 이송!`,
        detail: `${latestPlayer.name}님이 거센 폭풍우를 만나 무인도로 표류했습니다. (3턴 격리)`,
        badge: '무인도 3턴',
        badgeColor: 'indigo',
      });
      decisionNotice = `🏝️ [${latestPlayer.name}] 님이 황금열쇠 카드로 무인도로 강제 이송되었습니다! (3턴 격리)`;
      setDecisionNotice(decisionNotice);
      broadcastSyncState({
        players: nextPlayers,
        isDouble: false,
        doubleCount: 0,
        activeModal: null,
        activeObserverModal: null,
        activeObserverDetail: '',
        lastDecisionNotice: decisionNotice,
      });
      registerTimer(() => endTurn(false, currentTurnSeq), Math.max(3000, speedConfig.modalActionDelayMs), currentTurnSeq);
    } else if (card.type === 'move_space') {
      decisionNotice = `🛸 [${latestPlayer.name}] 님이 황금열쇠 [${card.title}] 카드로 우주정거장으로 즉시 이동합니다!`;
      setDecisionNotice(decisionNotice);
      warpToDestination(card.targetPos ?? 20, false, {
        title: `🛸 [우주여행 초대권] 우주정거장 직행!`,
        detail: `${latestPlayer.name}님이 NASA 특별 초청으로 우주정거장에 즉시 도착했습니다!`,
        badge: '우주정거장 이동',
        badgeColor: 'purple',
        lastDecisionNotice: decisionNotice,
      });
    } else {
      registerTimer(() => endTurn(rolledDouble, currentTurnSeq), Math.max(3000, speedConfig.modalActionDelayMs), currentTurnSeq);
    }
  };

  // Warp to Destination (Space Travel or Golden Key teleport)
  const warpToDestination = (
    destPos: number,
    rolledDoubleOnArrival: boolean = false,
    broadcastOverride?: {
      title?: string;
      detail?: string;
      badge?: string;
      badgeColor?: BoardBroadcastMessage['badgeColor'];
      lastDecisionNotice?: string;
    }
  ) => {
    const currentSeq = turnSeqRef.current;
    const activeP = playersRef.current[activePlayerIndexRef.current];
    if (!activeP) return;

    setActiveModal(null);
    setIsTurnBusy(true);
    soundManager.playDiceLand();
    addLog(activeP.id, `🚀 ${activeP.name}가 [${BOARD_SPACES[destPos].name}]으로 공간이동했습니다!`, 'event');
    triggerBroadcast({
      category: 'space_travel',
      playerId: activeP.id,
      playerName: activeP.name,
      playerColor: activeP.color,
      isAI: activeP.isAI,
      title: broadcastOverride?.title || `🛸 [${BOARD_SPACES[destPos].name}] 워프 이동 완료!`,
      detail: broadcastOverride?.detail || `${activeP.name}님이 우주여행 워프 기술로 즉시 목적지에 도착했습니다!`,
      badge: broadcastOverride?.badge || '워프 완료',
      badgeColor: broadcastOverride?.badgeColor || 'purple',
    });

    const nextPlayersRaw = playersRef.current.map(p =>
      p.id === activeP.id ? { ...p, pos: destPos, prevPos: activeP.pos, spaceTravelQueued: false } : p
    );
    const nextPlayers = updateTotalAssets(nextPlayersRaw, cellsRef.current);
    playersRef.current = nextPlayers;
    setPlayers(nextPlayers);

    broadcastSyncState({
      players: nextPlayers,
      activeModal: null,
      activeObserverModal: null,
      activeObserverDetail: '',
      ...(broadcastOverride?.lastDecisionNotice !== undefined ? { lastDecisionNotice: broadcastOverride.lastDecisionNotice } : {}),
    });

    registerTimer(() => {
      const latestPlayer = playersRef.current.find(p => p.id === activeP.id) || { ...activeP, pos: destPos, spaceTravelQueued: false };
      handleSpaceAction(latestPlayer, BOARD_SPACES[destPos], currentSeq, rolledDoubleOnArrival);
    }, speedConfig.modalActionDelayMs, currentSeq);
  };

  // Start Space Travel selection
  const handleStartSpaceTravel = () => {
    setActiveModal('space_travel');
    broadcastSyncState({ activeModal: 'space_travel' });
  };

  // Start Tile Remote Upgrade
  const handleConfirmStartUpgrade = (spaceId: number, newBuildings: any, cost: number) => {
    confirmPurchase(newBuildings, cost, spaceId);
  };

  // Island Escape Actions
  const handleUseIslandEscapeCard = (player: Player) => {
    soundManager.playGoldenKey();
    const decisionNotice = `🚢 [${player.name}] 님이 무인도 탈출 카드를 사용하여 즉시 탈출했습니다! 주사위를 굴려 전진하세요.`;
    addLog(player.id, `🚢 ${player.name}가 무인도 탈출 카드를 사용하여 즉시 탈출했습니다! (주사위 굴려 이동)`, 'event');
    triggerBroadcast({
      category: 'island',
      playerId: player.id,
      playerName: player.name,
      playerColor: player.color,
      isAI: player.isAI,
      title: `🚢 [무인도 탈출] 탈출권 사용!`,
      detail: `${player.name}님이 탈출선 티켓으로 즉시 무인도를 빠져나왔습니다. 주사위를 굴려 전진하세요!`,
      badge: '무인도 탈출',
      badgeColor: 'sky',
    });
    setPlayers(prev => {
      const next = prev.map(p => p.id === player.id ? {
        ...p,
        islandTurnsLeft: 0,
        hasIslandEscapeCard: Math.max(0, p.hasIslandEscapeCard - 1),
      } : p);
      playersRef.current = next;
      return next;
    });
    setActiveModal(null);
    setActiveObserverModal(null);
    setIsTurnBusy(false);
    setIsRolling(false);
    setIsTumbling(false);
    setDecisionNotice(decisionNotice);
    broadcastSyncState({
      activeModal: null,
      activeObserverModal: null,
      activeObserverDetail: '',
      lastDecisionNotice: decisionNotice,
    });
  };

  const handlePayIslandBail = (player: Player) => {
    const fee = 20;
    if (player.money < fee) {
      alert('보석금 20만 원이 부족합니다.');
      return;
    }
    soundManager.playCashGain();
    showFloatingEffect(player.id, fee, false);
    setSocialFund(prev => prev + fee);
    setPlayers(prev => {
      const next = prev.map(p => p.id === player.id ? {
        ...p,
        money: p.money - fee,
        islandTurnsLeft: 0,
      } : p);
      playersRef.current = next;
      return updateTotalAssets(next, cellsRef.current);
    });
    const decisionNotice = `🚤 [${player.name}] 님이 보석금 ${fee}만 원을 납부하고 무인도를 탈출했습니다. 주사위를 굴려 전진하세요!`;
    addLog(player.id, `🚤 ${player.name}가 보석금 ${fee}만 원을 납부하고 무인도를 탈출했습니다. (주사위 굴려 이동)`, 'event');
    triggerBroadcast({
      category: 'island',
      playerId: player.id,
      playerName: player.name,
      playerColor: player.color,
      isAI: player.isAI,
      title: `🚤 [무인도 탈출] 보석금 납부 (-${fee}만 원)`,
      detail: `${player.name}님이 보석금을 납부하고 무인도를 즉시 탈출했습니다. 주사위를 굴려 전진하세요!`,
      badge: '보석금 탈출',
      badgeColor: 'sky',
    });
    setActiveModal(null);
    setActiveObserverModal(null);
    setIsTurnBusy(false);
    setIsRolling(false);
    setIsTumbling(false);
    setDecisionNotice(decisionNotice);
    broadcastSyncState({
      activeModal: null,
      activeObserverModal: null,
      activeObserverDetail: '',
      lastDecisionNotice: decisionNotice,
    });
  };

  const handleTryIslandDouble = () => {
    const activeP = playersRef.current[activePlayerIndexRef.current];
    if (!activeP) return;

    setActiveModal(null);
    setActiveObserverModal(null);

    setIsTurnBusy(true);
    setIsRolling(true);
    setIsTumbling(true);

    const currentTurnSeq = turnSeqRef.current;
    const d1 = Math.floor(Math.random() * 6) + 1;
    const d2 = Math.floor(Math.random() * 6) + 1;
    const rolledDoubleVal = (d1 === d2);
    const total = d1 + d2;

    const totalTicks = speedConfig.diceRollTicks;
    const tickInterval = speedConfig.diceRollIntervalMs;

    soundManager.playDiceRoll(totalTicks * tickInterval);

    // Broadcast dice roll to multiplayer room
    if (isMultiplayer && currentRoom) {
      const socket = getSocket();
      socket.emit('dice_rolled', {
        roomId: currentRoom.id,
        dice: [d1, d2],
        isDouble: rolledDoubleVal,
        doubleCount: 0,
        playerIndex: activePlayerIndexRef.current,
        isIslandEscape: true,
      });
    }

    let count = 0;
    const interval = registerInterval(() => {
      if (currentTurnSeq !== turnSeqRef.current) {
        window.clearInterval(interval);
        return;
      }

      setCurrentDice([
        Math.floor(Math.random() * 6) + 1,
        Math.floor(Math.random() * 6) + 1,
      ]);
      count++;

      if (count >= totalTicks) {
        window.clearInterval(interval);
        setCurrentDice([d1, d2]);
        setLastDice([d1, d2]);
        setIsTumbling(false);
        soundManager.playDiceLand();

        if (rolledDoubleVal) {
          // Double escape success!
          soundManager.playDoubleBonus();
          setIsDouble(false);
          setDoubleCount(0);
          doubleCountRef.current = 0;
          rolledDoubleRef.current = false;

          const decisionNotice = `🎯 [${activeP.name}] 님이 [${d1}, ${d2}] 더블로 무인도를 극적 탈출! (${total}칸 전진)`;
          addLog(activeP.id, `🎯 [무인도 탈출] ${activeP.name} 주사위 [${d1}, ${d2}] 더블 성공! 즉시 무인도를 탈출하여 ${total}칸 전진합니다!`, 'event');
          triggerBroadcast({
            category: 'island',
            playerId: activeP.id,
            playerName: activeP.name,
            playerColor: activeP.color,
            isAI: activeP.isAI,
            title: `🎯 [무인도 탈출] 더블 [${d1}, ${d2}] 성공!`,
            detail: `${activeP.name}님이 주사위 더블로 극적으로 탈출하여 ${total}칸 전진합니다!`,
            badge: `더블 탈출 (${total}칸)`,
            badgeColor: 'amber',
          });
          setDecisionNotice(decisionNotice);

          setPlayers(prev => {
            const next = prev.map(p => p.id === activeP.id ? { ...p, islandTurnsLeft: 0 } : p);
            playersRef.current = next;
            return next;
          });

          broadcastSyncState({
            activeModal: null,
            activeObserverModal: null,
            activeObserverDetail: '',
            lastDecisionNotice: decisionNotice,
          });

          // Move player step by step from Island (pos 8)
          // rolledDoubleVal is false so that arrival tile doesn't grant extra double turn
          movePlayerStepByStep(activeP, total, currentTurnSeq, false, false);
        } else {
          // Double escape failed!
          soundManager.playTollPenalty();
          setIsRolling(false);
          setIsDouble(false);
          setDoubleCount(0);
          doubleCountRef.current = 0;
          rolledDoubleRef.current = false;

          const remainingTurns = Math.max(0, activeP.islandTurnsLeft - 1);
          const decisionNotice = remainingTurns > 0
            ? `❌ [${activeP.name}] 님이 무인도 탈출 실패! [${d1}, ${d2}] (남은 격리: ${remainingTurns}턴)`
            : `❌ [${activeP.name}] 님이 무인도 탈출 실패! [${d1}, ${d2}] (3턴 격리 종료, 다음 턴부터 정상 이동)`;

          addLog(activeP.id, `❌ 무인도 탈출 주사위 [${d1}, ${d2}] 실패! (남은 격리: ${remainingTurns}턴)`, 'event');
          triggerBroadcast({
            category: 'island',
            playerId: activeP.id,
            playerName: activeP.name,
            playerColor: activeP.color,
            isAI: activeP.isAI,
            title: `❌ [무인도 탈출] 더블 [${d1}, ${d2}] 실패`,
            detail: `${activeP.name}님이 탈출에 실패했습니다. (남은 격리: ${remainingTurns}턴)`,
            badge: '탈출 실패',
            badgeColor: 'rose',
          });
          setDecisionNotice(decisionNotice);

          setPlayers(prev => {
            const next = prev.map(p => p.id === activeP.id ? { ...p, islandTurnsLeft: remainingTurns } : p);
            playersRef.current = next;
            return next;
          });

          broadcastSyncState({
            activeModal: null,
            activeObserverModal: null,
            activeObserverDetail: '',
            lastDecisionNotice: decisionNotice,
          });

          registerTimer(() => {
            setIsTurnBusy(false);
            endTurn(false, currentTurnSeq);
          }, Math.max(2200, speedConfig.modalActionDelayMs), currentTurnSeq);
        }
      }
    }, tickInterval);
  };

  // Debt & Loan confirmation
  const handleConfirmLoan = (loanAmountParam: number) => {
    if (!debtModalData) return;
    const { payer, debtAmount, totalRequiredAmount, recipient, onSuccess } = debtModalData;
    const loanAmount = loanAmountParam || debtAmount;
    const fullAmount = totalRequiredAmount || (payer.money + debtAmount);

    soundManager.playCashGain();
    const currentP = playersRef.current.find(p => p.id === payer.id) || payer;

    const updatedPayer: Player = {
      ...currentP,
      money: 0,
      debt: (currentP.debt || 0) + loanAmount,
      hasUsedLoan: true,
    };

    const updatedRecipient: Player | null = recipient ? {
      ...recipient,
      money: recipient.money + fullAmount,
    } : null;

    const loanNotice = `🏦 [${payer.name}] 님이 긴급 대출 ${loanAmount}만 원을 실행하여 ${fullAmount}만 원을 완납했습니다.`;
    addLog(payer.id, `🏦 ${payer.name}가 긴급 대출 ${loanAmount}만 원을 받아 부족금을 완납했습니다.`, 'event');
    triggerBroadcast({
      category: 'fund',
      playerId: payer.id,
      playerName: payer.name,
      playerColor: payer.color,
      isAI: payer.isAI,
      title: `🏦 [긴급 대출 실행] +${loanAmount}만 원`,
      detail: `${payer.name}님이 은행 긴급 대출로 파산 위기를 넘겼습니다.`,
      badge: '대출 실행',
      badgeColor: 'amber',
    });
    setDecisionNotice(loanNotice);
    onSuccess(updatedPayer, updatedRecipient);
  };

  const handleConfirmSellProperties = (salePlans: PropertySalePlan[], totalRefund: number) => {
    if (!debtModalData) return;
    const { payer, debtAmount, totalRequiredAmount, recipient, onSuccess } = debtModalData;
    const fullAmount = totalRequiredAmount || (payer.money + debtAmount);

    soundManager.playCashGain();

    const nextCells: Record<number, CellState> = { ...cellsRef.current };
    salePlans.forEach(plan => {
      if (plan.sellLand) {
        nextCells[plan.spaceId] = {
          owner: null,
          buildings: { hasVilla: false, hasBuilding: false, hasHotel: false, isLandmark: false },
          currentToll: 0,
        };
      } else {
        const currentCell = nextCells[plan.spaceId];
        if (currentCell) {
          const nextBuildings = { ...currentCell.buildings };
          if (plan.soldBuildings.includes('villa')) nextBuildings.hasVilla = false;
          if (plan.soldBuildings.includes('building')) nextBuildings.hasBuilding = false;
          if (plan.soldBuildings.includes('hotel')) nextBuildings.hasHotel = false;
          if (plan.soldBuildings.includes('landmark')) nextBuildings.isLandmark = false;
          nextCells[plan.spaceId] = {
            ...currentCell,
            buildings: nextBuildings,
            currentToll: calculateToll(BOARD_SPACES[plan.spaceId], nextBuildings),
          };
        }
      }
    });
    cellsRef.current = nextCells;
    setCells(nextCells);

    const remainingMoney = (payer.money + totalRefund) - fullAmount;
    const currentP = playersRef.current.find(p => p.id === payer.id) || payer;
    const updatedPayer: Player = {
      ...currentP,
      money: remainingMoney,
    };
    const updatedRecipient: Player | null = recipient ? {
      ...recipient,
      money: recipient.money + fullAmount,
    } : null;

    const sellNotice = `🏛️ [${payer.name}] 님이 부동산 ${salePlans.length}건을 매각하여 +${totalRefund}만 원을 확보하고 완납했습니다.`;
    addLog(payer.id, `🏛️ ${payer.name}가 부동산 ${salePlans.length}건을 매각하여 +${totalRefund}만 원을 확보했습니다.`, 'event');
    triggerBroadcast({
      category: 'purchase',
      playerId: payer.id,
      playerName: payer.name,
      playerColor: payer.color,
      isAI: payer.isAI,
      title: `🏛️ [부동산 매각] +${totalRefund}만 원 확보`,
      detail: `${payer.name}님이 부동산을 긴급 처분하여 부채를 변제했습니다.`,
      badge: '자산 매각',
      badgeColor: 'slate',
    });
    setDecisionNotice(sellNotice);
    onSuccess(updatedPayer, updatedRecipient);
  };

  const handleVoluntaryBankruptcy = () => {
    if (!debtModalData) return;
    const bankruptP = debtModalData.payer;
    const bankruptNotice = `💥 [${bankruptP.name}] 님이 최종 파산했습니다!`;
    triggerBroadcast({
      category: 'bankrupt',
      playerId: bankruptP.id,
      playerName: bankruptP.name,
      playerColor: bankruptP.color,
      isAI: bankruptP.isAI,
      title: `💥 [파산 선언] ${bankruptP.name} 최종 파산!`,
      detail: `${bankruptP.name}님이 채무를 변제하지 못하고 파산 처리되었습니다.`,
      badge: '파산 탈락',
      badgeColor: 'rose',
    });
    setDecisionNotice(bankruptNotice);
    setActiveModal(null);
    setDebtModalData(null);
    checkGameOver(playersRef.current.map(p => p.id === bankruptP.id ? { ...p, money: -999 } : p));
  };

  const handleRepayDebt = () => {
    const activeP = playersRef.current[activePlayerIndexRef.current];
    if (!activeP || activeP.debt <= 0 || activeP.money < activeP.debt) return;
    const repayAmount = activeP.debt;
    soundManager.playCashGain();
    showFloatingEffect(activeP.id, repayAmount, false);

    setPlayers(prev => {
      const next = prev.map(p => p.id === activeP.id ? {
        ...p,
        money: p.money - repayAmount,
        debt: 0,
        hasUsedLoan: false,
      } : p);
      playersRef.current = next;
      return updateTotalAssets(next, cellsRef.current);
    });
    addLog(activeP.id, `💳 ${activeP.name}가 대출 빚 ${repayAmount}만 원을 전액 상환했습니다.`, 'event');
    broadcastSyncState();
  };

  // Reset Game
  const resetGame = () => {
    clearAllGameTimers();
    if (isMultiplayer && currentRoom) {
      const socket = getSocket();
      socket.emit('restart_game', { roomId: currentRoom.id, newGameState: {} });
    } else {
      handleStartGameFromSetup(gameConfig, ['플레이어 1', '플레이어 2'], ['red', 'blue']);
    }
  };

  const handleExitToLobby = () => {
    clearAllGameTimers();
    turnSeqRef.current++;
    setIsRolling(false);
    setIsTumbling(false);
    setIsTurnBusy(false);
    setActiveModal(null);
    setGameOverData(null);
    gameOverDataRef.current = null;
    setShowGameOverModal(false);
    setDebtModalData(null);
    remainingSecondsRef.current = null;
    setRemainingSeconds(null);

    if (isMultiplayer && currentRoom) {
      const socket = getSocket();
      socket.emit('leave_room', { roomId: currentRoom.id });
      setCurrentRoom(null);
      setIsMultiplayer(false);
    }
    clearGameSession();
    setSavedSession(null);
    setAppScreen('lobby');
  };

  // Start Game from Local Setup
  const handleStartGameFromSetup = (
    config: GameModeConfig,
    names: string[],
    airplaneColors: AirplaneColorId[]
  ) => {
    clearAllGameTimers();
    turnSeqRef.current++;
    setIsMultiplayer(false);
    setGameConfig(config);

    const newPlayers = createPlayersForMode(
      config.humanCount,
      config.aiCount,
      INITIAL_MONEY,
      names,
      airplaneColors
    );

    const initCells: Record<number, CellState> = {};
    BOARD_SPACES.forEach((s) => {
      initCells[s.id] = {
        owner: null,
        buildings: { hasVilla: false, hasBuilding: false, hasHotel: false, isLandmark: false },
        currentToll: 0,
      };
    });

    setPlayers(newPlayers);
    playersRef.current = newPlayers;
    setCells(initCells);
    cellsRef.current = initCells;
    setActivePlayerIndex(0);
    activePlayerIndexRef.current = 0;
    turnCountRef.current = 1;
    turnBannerNonceRef.current = 0;
    lastHandledTurnBannerNonceRef.current = 0;
    setTurnCount(1);
    socialFundRef.current = 50;
    setSocialFund(50);

    if (config.timeLimitMinutes) {
      const totalSec = config.timeLimitMinutes * 60;
      remainingSecondsRef.current = totalSec;
      setRemainingSeconds(totalSec);
    } else {
      remainingSecondsRef.current = null;
      setRemainingSeconds(null);
    }

    setGameOverData(null);
    gameOverDataRef.current = null;
    setShowGameOverModal(false);
    setActiveModal(null);
    setGameLogs([]);

    addLog(0, "✨ 새 로컬 게임이 시작되었습니다!", "event");
    triggerTurnBanner(SPEED_CONFIGS[config.speed || 'normal'].bannerDurationMs);
    setAppScreen('playing');
  };

  // Helper to ensure socket is connected before emitting lobby actions with timeout
  const emitLobbyRequest = (event: string, payload: any, onResponse: (err: any, res: any) => void) => {
    const socket = getSocket('964');
    const runEmit = () => {
      socket.timeout(12000).emit(event, payload, onResponse);
    };

    if (socket.connected) {
      runEmit();
      return;
    }

    socket.connect();
    let settled = false;
    const waitTimer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      socket.off('connect', onReady);
      onResponse(new Error('CONNECT_TIMEOUT'), null);
    }, 10000);

    const onReady = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(waitTimer);
      runEmit();
    };
    socket.once('connect', onReady);
  };

  // Lobby Handlers
  const handleCreateRoom = (
    customCode?: string,
    config?: any,
    profileOverride?: { name?: string; color?: AirplaneColorId }
  ) => {
    setIsLobbyLoading(true);
    setLobbyError(null);
    const freshToken = createFreshPlayerToken();
    playerTokenRef.current = freshToken;
    const effectiveName = (profileOverride?.name || myProfileRef.current.name).trim() || '플레이어 1';
    const effectiveColor = profileOverride?.color || myProfileRef.current.color;

    emitLobbyRequest('create_room', {
      accessCode: '964',
      customRoomId: customCode?.replace(/\s+/g, '').toUpperCase(),
      playerName: effectiveName,
      playerColor: effectiveColor,
      playerToken: freshToken,
      config,
    }, (err: any, res: any) => {
      setIsLobbyLoading(false);
      if (err) {
        setLobbyError('서버 연결 시간이 초과되었습니다. 잠시 후 다시 시도해주세요.');
        return;
      }
      if (res?.success) {
        setCurrentRoom(res.room);
        setMyPlayerIndex(0);
        myPlayerIndexRef.current = 0;
        if (res.playerToken) {
          playerTokenRef.current = res.playerToken;
          setTabToken(res.playerToken);
        }
        setIsMultiplayer(true);
        setAppScreen('waiting');
        saveGameSession({
          roomId: res.roomId,
          playerToken: res.playerToken || freshToken,
          playerIndex: 0,
          playerName: effectiveName,
          playerColor: effectiveColor,
          status: 'waiting',
        });
        setSavedSession(getSavedGameSession());
      } else {
        setLobbyError(res?.error || '방 생성에 실패했습니다.');
      }
    });
  };

  const handleJoinRoom = (
    roomId: string,
    profileOverride?: { name?: string; color?: AirplaneColorId }
  ) => {
    const normalizedRoomId = (roomId || '')
      .replace(/방\s*코드\s*:?/gi, '')
      .replace(/\s+/g, '')
      .trim()
      .toUpperCase();
    if (!normalizedRoomId) {
      setLobbyError('방 코드를 입력해주세요.');
      return;
    }

    setIsLobbyLoading(true);
    setLobbyError(null);
    const freshToken = createFreshPlayerToken();
    playerTokenRef.current = freshToken;
    const effectiveName = (profileOverride?.name || myProfileRef.current.name).trim() || '플레이어 1';
    const effectiveColor = profileOverride?.color || myProfileRef.current.color;

    emitLobbyRequest('join_room', {
      accessCode: '964',
      roomId: normalizedRoomId,
      playerName: effectiveName,
      playerColor: effectiveColor,
      playerToken: freshToken,
    }, (err: any, res: any) => {
      setIsLobbyLoading(false);
      if (err) {
        setLobbyError('서버 연결 시간이 초과되었습니다. 네트워크 상태를 확인하고 다시 시도해주세요.');
        return;
      }
      if (res?.success) {
        setInvitedRoomCode(null);
        setCurrentRoom(res.room);
        setMyPlayerIndex(res.myPlayerIndex);
        myPlayerIndexRef.current = res.myPlayerIndex;
        if (res.playerToken) {
          playerTokenRef.current = res.playerToken;
          setTabToken(res.playerToken);
        }
        setIsMultiplayer(true);

        const meInRoom = res.room?.players?.find((p: any) => p.playerIndex === res.myPlayerIndex);
        const resolvedName = meInRoom?.name || effectiveName;
        const resolvedColor = (meInRoom?.color as AirplaneColorId) || effectiveColor;

        if (res.isReconnecting || res.room?.status === 'in_game') {
          if (res.gameState) {
            restoreGameState(res.gameState);
          }
          setAppScreen('playing');
          saveGameSession({
            roomId: res.roomId,
            playerToken: res.playerToken || freshToken,
            playerIndex: res.myPlayerIndex,
            playerName: resolvedName,
            playerColor: resolvedColor,
            status: 'in_game',
          });
          setSavedSession(getSavedGameSession());
          addLog(res.myPlayerIndex, `🟢 게임에 성공적으로 재접속되었습니다!`, 'event');
          triggerBroadcast({
            category: 'turn',
            playerId: res.myPlayerIndex,
            playerName: resolvedName,
            playerColor: resolvedColor,
            isAI: false,
            title: `🟢 [${resolvedName}] 재접속 완료`,
            detail: '게임에 다시 연결되었습니다. 실시간 플레이를 이어갑니다.',
            badge: '재접속 완료',
            badgeColor: 'emerald',
          });
        } else {
          setAppScreen('waiting');
          saveGameSession({
            roomId: res.roomId,
            playerToken: res.playerToken || freshToken,
            playerIndex: res.myPlayerIndex,
            playerName: resolvedName,
            playerColor: resolvedColor,
            status: 'waiting',
          });
          setSavedSession(getSavedGameSession());
        }
      } else {
        setLobbyError(res?.error || '방 입장에 실패했습니다. 코드를 확인해주세요.');
      }
    });
  };

  const handleReconnectSession = (sessionToReconnect: SavedGameSession) => {
    setIsLobbyLoading(true);
    setLobbyError(null);

    emitLobbyRequest('reconnect_room', {
      roomId: sessionToReconnect.roomId,
      playerToken: sessionToReconnect.playerToken,
      playerIndex: sessionToReconnect.playerIndex,
      playerName: sessionToReconnect.playerName || myProfile.name,
    }, (err: any, res: any) => {
      setIsLobbyLoading(false);
      if (err) {
        setLobbyError('서버 연결 시간이 초과되었습니다. 잠시 후 다시 시도해주세요.');
        return;
      }
      if (res?.success) {
        setCurrentRoom(res.room);
        setMyPlayerIndex(res.myPlayerIndex);
        myPlayerIndexRef.current = res.myPlayerIndex;
        const resolvedToken = res.playerToken || sessionToReconnect.playerToken;
        if (resolvedToken) {
          playerTokenRef.current = resolvedToken;
          setTabToken(resolvedToken);
        }
        setIsMultiplayer(true);
        setOpponentConnected(true);

        const meInRoom = res.room?.players?.find((p: any) => p.playerIndex === res.myPlayerIndex);
        const resolvedName = meInRoom?.name || sessionToReconnect.playerName || myProfile.name;
        const resolvedColor = meInRoom?.color || sessionToReconnect.playerColor || myProfile.color;

        if (res.status === 'in_game' || res.room?.status === 'in_game') {
          if (res.gameState) {
            restoreGameState(res.gameState);
          }
          setAppScreen('playing');
          saveGameSession({
            roomId: res.roomId,
            playerToken: resolvedToken,
            playerIndex: res.myPlayerIndex,
            playerName: resolvedName,
            playerColor: resolvedColor,
            status: 'in_game',
          });
          setSavedSession(getSavedGameSession());
          addLog(res.myPlayerIndex, `🟢 게임에 성공적으로 재접속되었습니다!`, 'event');
          triggerBroadcast({
            category: 'turn',
            playerId: res.myPlayerIndex,
            playerName: resolvedName,
            playerColor: resolvedColor,
            isAI: false,
            title: `🟢 [${resolvedName}] 재접속 완료`,
            detail: '게임에 다시 연결되었습니다. 실시간 플레이를 이어갑니다.',
            badge: '재접속 완료',
            badgeColor: 'emerald',
          });
        } else {
          setAppScreen('waiting');
          saveGameSession({
            roomId: res.roomId,
            playerToken: resolvedToken,
            playerIndex: res.myPlayerIndex,
            playerName: resolvedName,
            playerColor: resolvedColor,
            status: 'waiting',
          });
          setSavedSession(getSavedGameSession());
        }
      } else {
        setLobbyError(res?.error || '재접속에 실패했습니다. 방이 종료되었거나 유효하지 않습니다.');
        clearGameSession();
        setSavedSession(null);
      }
    });
  };

  const handleClearSavedSession = () => {
    clearGameSession();
    setSavedSession(null);
  };

  // Waiting Room Handlers
  const handleToggleReady = () => {
    if (!currentRoom) return;
    const socket = getSocket();
    socket.emit('toggle_ready', { roomId: currentRoom.id });
  };

  const handleStartMultiplayerGame = () => {
    if (!currentRoom) return;
    const socket = getSocket();
    socket.emit('start_game', {
      roomId: currentRoom.id,
      initialGameState: {},
    });
  };

  const handleLeaveWaitingRoom = () => {
    if (currentRoom) {
      const socket = getSocket();
      socket.emit('leave_room', { roomId: currentRoom.id });
    }
    clearGameSession();
    setSavedSession(null);
    setCurrentRoom(null);
    setIsMultiplayer(false);
    setAppScreen('lobby');
  };

  const handleSendWaitingChat = (text: string) => {
    if (!currentRoom) return;
    const socket = getSocket();
    const meInRoom = currentRoom.players.find(p => p.playerIndex === myPlayerIndex);
    socket.emit('send_chat', {
      roomId: currentRoom.id,
      text,
      senderName: meInRoom?.name || myProfile.name,
      senderColor: meInRoom?.color || myProfile.color,
    });
  };

  const handleSendInGameReaction = (emoji: string) => {
    if (!currentRoom) return;
    const socket = getSocket();
    const meInRoom = currentRoom.players.find(p => p.playerIndex === myPlayerIndex);
    socket.emit('send_reaction', {
      roomId: currentRoom.id,
      emoji,
      senderName: meInRoom?.name || myProfile.name,
    });
  };

  const handleUpdateProfile = (name: string, color: AirplaneColorId) => {
    const cleanName = name.trim() || '플레이어 1';
    myProfileRef.current = { name: cleanName, color };
    setMyProfile({ name: cleanName, color });
    saveSavedUserProfile({ name: cleanName, color });
    if (currentRoom) {
      const socket = getSocket();
      socket.emit('update_profile', { roomId: currentRoom.id, name: cleanName, color });
    }
  };

  // Gate Screen authentication success
  const handleAuthenticated = (code: string) => {
    saveAccessCode(code);
    setAppScreen('lobby');
  };

  const handleLogoutCode = () => {
    clearAccessCode();
    setAppScreen('gate');
  };

  // Render Gate Screen
  if (appScreen === 'gate') {
    return <GateScreen onAuthenticated={handleAuthenticated} />;
  }

  // Render Lobby
  if (appScreen === 'lobby') {
    return (
      <MultiplayerLobby
        socketConnected={socketConnected}
        playerName={myProfile.name}
        playerColor={myProfile.color}
        invitedRoomCode={invitedRoomCode}
        savedSession={savedSession}
        onReconnectSession={handleReconnectSession}
        onClearSavedSession={handleClearSavedSession}
        onUpdateProfile={handleUpdateProfile}
        onCreateRoom={handleCreateRoom}
        onJoinRoom={handleJoinRoom}
        onStartOfflineMode={() => setAppScreen('setup')}
        onLogoutCode={handleLogoutCode}
        isLoading={isLobbyLoading}
        errorMessage={lobbyError}
      />
    );
  }

  // Render Waiting Room
  if (appScreen === 'waiting' && currentRoom) {
    return (
      <WaitingRoom
        room={currentRoom}
        myPlayerIndex={myPlayerIndex}
        onToggleReady={handleToggleReady}
        onStartGame={handleStartMultiplayerGame}
        onLeaveRoom={handleLeaveWaitingRoom}
        onUpdateProfile={handleUpdateProfile}
        onSendMessage={handleSendWaitingChat}
      />
    );
  }

  // Render Local Setup Screen
  if (appScreen === 'setup') {
    return (
      <GameSetupScreen
        onStartGame={handleStartGameFromSetup}
      />
    );
  }

  // Active player & cell state
  const activePlayer = players[activePlayerIndex] || players[0];
  const activeSpace = BOARD_SPACES[activePlayer.pos];
  const activeCellState = cells[activePlayer.pos] || {
    owner: null,
    buildings: { hasVilla: false, hasBuilding: false, hasHotel: false, isLandmark: false },
    currentToll: 0,
  };

  const isMyTurn = !isMultiplayer || (activePlayerIndex === myPlayerIndex);
  const isRollDisabled = isTurnBusy || isRolling || isTumbling || activePlayer.isAI || activeModal !== null || showGameOverModal || !isMyTurn;

  return (
    <div className="min-h-screen w-full bg-[#08120a] text-slate-100 flex flex-col items-center justify-start lg:justify-center p-2 sm:p-3 overflow-x-hidden relative">
      {/* Background Ambience */}
      <div className="fixed inset-0 bg-[radial-gradient(ellipse_70%_60%_at_50%_35%,rgba(74,222,128,0.12),rgba(0,0,0,0.85))] pointer-events-none" />
      <div className="fixed -top-24 left-1/2 -translate-x-1/2 w-[700px] h-[700px] bg-amber-500/5 rounded-full blur-3xl pointer-events-none" />
      <div className="fixed bottom-0 right-0 w-96 h-96 bg-emerald-900/10 rounded-full blur-3xl pointer-events-none" />

      {/* Floating Cash Particles */}
      <FloatingCashEffect effects={floatingEffects} />

      {/* Multiplayer Realtime HUD Overlay */}
      {isMultiplayer && currentRoom && (
        <InGameMultiplayerHUD
          roomId={currentRoom.id}
          myPlayerIndex={myPlayerIndex}
          players={players}
          activePlayerIndex={activePlayerIndex}
          opponentConnected={opponentConnected}
          messages={currentRoom.messages || []}
          onSendMessage={handleSendWaitingChat}
          onSendReaction={handleSendInGameReaction}
          activeObserverModal={activeObserverModal}
          activeObserverDetail={activeObserverDetail}
          lastDecisionNotice={lastDecisionNotice}
          reactions={floatingReactions}
        />
      )}

      {/* Turn Transition Banner */}
      <TurnTransitionBanner
        player={activePlayer}
        turnCount={turnCount}
        visible={turnBannerVisible}
      />

      {/* Floating Victory Modal Reopen */}
      {gameOverData && !showGameOverModal && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-40 animate-pulse hover:animate-none">
          <button
            type="button"
            onClick={() => setShowGameOverModal(true)}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 via-yellow-400 to-amber-500 text-slate-950 font-black text-xs sm:text-sm shadow-xl flex items-center gap-2 border-2 border-amber-200 cursor-pointer"
          >
            <Trophy className="w-4 h-4 text-slate-950" />
            <span>🏆 [{gameOverData.winner.name} 승리!] 결과창 다시 열기</span>
          </button>
        </div>
      )}

      {/* Main Grid: Board + Sidebar */}
      <div className="w-full max-w-[1440px] mx-auto flex flex-col lg:flex-row items-center lg:items-center justify-center gap-3 sm:gap-6 z-10">
        {/* Board View */}
        <main className="w-full flex-1 flex flex-col items-center justify-center">
          <Board
            spaces={BOARD_SPACES}
            cells={cells}
            players={players}
            activePlayerIndex={activePlayerIndex}
            onRollDice={triggerDiceRoll}
            onSpaceTravel={handleStartSpaceTravel}
            isRolling={isRolling}
            isTumbling={isTumbling}
            isDiceDisabled={isRollDisabled}
            currentDice={currentDice}
            isDouble={isDouble}
            highlightedCellId={activePlayer.pos}
            isDestinationSelectionActive={activeModal === 'space_travel'}
            selectedDestinationSpace={selectedWarpSpace}
            onConfirmDestination={(destPos) => {
              setSelectedWarpSpace(null);
              warpToDestination(destPos);
            }}
            onCancelDestination={() => {
              setSelectedWarpSpace(null);
            }}
            gameSpeed={currentSpeed}
            broadcast={boardBroadcast}
            onOpenIslandModal={() => isMyTurn && setActiveModal('island')}
            onCellClick={(id) => {
              if (activeModal === 'space_travel' && isMyTurn) {
                if (id !== 20) {
                  soundManager.playTilePass();
                  setSelectedWarpSpace(BOARD_SPACES[id]);
                }
              }
            }}
          />
        </main>

        {/* Sidebar */}
        <Sidebar
          players={players}
          activePlayerIndex={activePlayerIndex}
          gameLogs={gameLogs}
          gameConfig={gameConfig}
          soundEnabled={soundEnabled}
          onToggleSound={() => setSoundEnabled(!soundEnabled)}
          onExitToLobby={handleExitToLobby}
          onChangeSpeed={(spd) => setGameConfig(prev => ({ ...prev, speed: spd }))}
          socialFund={socialFund}
          currentTurnCount={turnCount}
          remainingSeconds={remainingSeconds}
          onRepayDebt={handleRepayDebt}
        />
      </div>

      {/* MODALS: Only active player interacts */}
      {isMyTurn && (
        <>
          {/* Purchase Modal */}
          {activeModal === 'purchase' && !activePlayer.isAI && (
            <PurchaseModal
              space={activeSpace}
              cellState={activeCellState}
              player={activePlayer}
              onConfirmPurchase={(buildings, cost) => confirmPurchase(buildings, cost)}
              onSkip={() => {
                const currentSeq = turnSeqRef.current;
                const skipNotice = `⏭️ [${activePlayer.name}] 님이 [${activeSpace.name}] 투자를 보류(패스)했습니다.`;
                addLog(activePlayer.id, `▶ ${activePlayer.name}가 [${activeSpace.name}] 투자를 보류했습니다.`, 'buy');
                triggerBroadcast({
                  category: 'pass',
                  playerId: activePlayer.id,
                  playerName: activePlayer.name,
                  playerColor: activePlayer.color,
                  isAI: activePlayer.isAI,
                  title: `⏭️ [${activeSpace.name}] 투자 보류 (패스)`,
                  detail: `${activePlayer.name}님이 이번 턴 투자를 건너뛰었습니다.`,
                  badge: '투자 보류',
                  badgeColor: 'slate',
                });
                setActiveModal(null);
                setDecisionNotice(skipNotice);
                broadcastSyncState({ activeModal: null, activeObserverModal: null, activeObserverDetail: '', lastDecisionNotice: skipNotice });
                registerTimer(() => endTurn(isDouble, currentSeq), Math.max(3000, speedConfig.modalActionDelayMs), currentSeq);
              }}
            />
          )}

          {/* Toll Modal */}
          {activeModal === 'toll' && currentTollData && !activePlayer.isAI && (
            <TollModal
              space={currentTollData.space}
              cellState={cells[currentTollData.space.id] || { owner: null, buildings: { hasVilla: false, hasBuilding: false, hasHotel: false, isLandmark: false }, currentToll: 0 }}
              payer={{ ...currentTollData.payer, pos: currentTollData.space.id }}
              owner={currentTollData.owner}
              onPayToll={() => executePayToll(currentTollData.space, currentTollData.owner, { ...currentTollData.payer, pos: currentTollData.space.id }, (cells[currentTollData.space.id] || { currentToll: 0 }).currentToll)}
              onTakeover={(takeoverCost) => executeTakeover(currentTollData.space, currentTollData.owner, { ...currentTollData.payer, pos: currentTollData.space.id }, (cells[currentTollData.space.id] || { currentToll: 0 }).currentToll, takeoverCost)}
              onUseFreePass={() => handleUseFreePass(currentTollData.space, currentTollData.owner, currentTollData.payer)}
            />
          )}

          {/* Emergency Debt Modal */}
          {activeModal === 'debt' && debtModalData && (
            <EmergencyDebtModal
              payer={debtModalData.payer}
              debtAmount={debtModalData.debtAmount}
              totalRequiredAmount={debtModalData.totalRequiredAmount}
              recipient={debtModalData.recipient}
              reasonText={debtModalData.reasonText}
              spaces={BOARD_SPACES}
              cells={cells}
              onTakeLoan={handleConfirmLoan}
              onSellProperties={handleConfirmSellProperties}
              onBankrupt={handleVoluntaryBankruptcy}
            />
          )}

          {/* Golden Key Modal */}
          {activeModal === 'golden_key' && currentGoldenKey && (
            <GoldenKeyModal
              card={currentGoldenKey}
              onConfirm={() => applyGoldenKey()}
            />
          )}

          {/* Start Tile Remote Upgrade Modal */}
          {activeModal === 'start_upgrade' && !activePlayer.isAI && (
            <StartUpgradeModal
              spaces={BOARD_SPACES}
              cells={cells}
              player={activePlayer}
              onConfirmUpgrade={(spaceId, newBuildings, cost) => handleConfirmStartUpgrade(spaceId, newBuildings, cost)}
              onSkip={() => {
                const currentSeq = turnSeqRef.current;
                const skipNotice = `🏁 [${activePlayer.name}] 님이 출발점 원격 증축 기회를 건너뛰었습니다.`;
                addLog(activePlayer.id, `🏁 ${activePlayer.name}가 출발점 원격 증축 기회를 건너뛰었습니다.`, 'event');
                triggerBroadcast({
                  category: 'pass',
                  playerId: activePlayer.id,
                  playerName: activePlayer.name,
                  playerColor: activePlayer.color,
                  isAI: activePlayer.isAI,
                  title: `⏭️ [출발점] 원격 증축 건너뛰기`,
                  detail: `${activePlayer.name}님이 이번 원격 증축 기회를 건너뛰었습니다.`,
                  badge: '증축 보류',
                  badgeColor: 'slate',
                });
                setActiveModal(null);
                setDecisionNotice(skipNotice);
                broadcastSyncState({ activeModal: null, activeObserverModal: null, activeObserverDetail: '', lastDecisionNotice: skipNotice });
                registerTimer(() => endTurn(isDouble, currentSeq), Math.max(3000, speedConfig.modalActionDelayMs), currentSeq);
              }}
            />
          )}

          {/* Island Modal */}
          {activeModal === 'island' && !activePlayer.isAI && activePlayer.islandTurnsLeft > 0 && (
            <IslandModal
              player={activePlayer}
              onUseEscapeCard={() => handleUseIslandEscapeCard(activePlayer)}
              onPayEscapeFee={() => handlePayIslandBail(activePlayer)}
              onTryDouble={handleTryIslandDouble}
              onClose={() => {
                setActiveModal(null);
                broadcastSyncState({ activeModal: null });
              }}
            />
          )}

          {/* Force Sell Land Modal */}
          {activeModal === 'force_sell_land' && !activePlayer.isAI && (
            <ForceSellModal
              mode="land"
              player={activePlayer}
              spaces={BOARD_SPACES}
              cells={cells}
              onConfirmSellLand={(spaceId, refund) => handleConfirmForceSellLand(spaceId, refund)}
              onConfirmSellBuilding={() => {}}
            />
          )}

          {/* Force Sell Building Modal */}
          {activeModal === 'force_sell_building' && !activePlayer.isAI && (
            <ForceSellModal
              mode="building"
              player={activePlayer}
              spaces={BOARD_SPACES}
              cells={cells}
              onConfirmSellLand={() => {}}
              onConfirmSellBuilding={(spaceId, bType, refund) => handleConfirmForceSellBuilding(spaceId, bType, refund)}
            />
          )}
        </>
      )}

      {/* Game Over Modal (Visible to all) */}
      {showGameOverModal && gameOverData && (
        <GameOverModal
          winner={gameOverData.winner}
          rankings={gameOverData.rankings}
          reason={gameOverData.reason}
          onRestart={resetGame}
          onExitToLobby={handleExitToLobby}
          onClose={() => {
            setShowGameOverModal(false);
            setActiveModal(null);
            setIsTurnBusy(false);
            setIsRolling(false);
            setIsTumbling(false);
          }}
        />
      )}
    </div>
  );
}
