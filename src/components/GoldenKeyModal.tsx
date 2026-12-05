import React from 'react';
import { motion } from 'motion/react';
import { GoldenKeyCard } from '../types';
import { Sparkles, Key, CheckCircle, PackagePlus, Compass } from 'lucide-react';

interface GoldenKeyModalProps {
  card: GoldenKeyCard;
  onConfirm: () => void;
}

export const GoldenKeyModal: React.FC<GoldenKeyModalProps> = ({ card, onConfirm }) => {
  const isEscapeCard = card.type === 'escape_card';
  const isFreePassCard = card.type === 'free_pass_card';
  const isInventoryCard = isEscapeCard || isFreePassCard;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
      <motion.div
        initial={{ rotateY: 90, scale: 0.7, opacity: 0 }}
        animate={{ rotateY: 0, scale: 1, opacity: 1 }}
        exit={{ rotateY: -90, scale: 0.7, opacity: 0 }}
        transition={{ type: 'spring', damping: 14, stiffness: 180 }}
        className="w-full max-w-sm bg-gradient-to-b from-[#241a05] via-[#1a1408] to-slate-950 rounded-2xl border-2 border-amber-400 shadow-[0_0_50px_rgba(251,191,36,0.35)] overflow-hidden text-slate-100 glow-gold"
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-amber-600 via-yellow-500 to-amber-600 p-4 text-slate-950 text-center relative overflow-hidden">
          <motion.div
            animate={{ rotate: 360 }}
            transition={{ repeat: Infinity, duration: 10, ease: "linear" }}
            className="absolute -right-6 -top-6 w-24 h-24 bg-white/20 rounded-full blur-xl pointer-events-none"
          />
          <div className="flex items-center justify-center gap-1.5 mb-1">
            <Key className="w-5 h-5 text-slate-950" />
            <span className="font-display font-black text-sm tracking-widest uppercase">
              GOLDEN KEY
            </span>
          </div>
          <h2 className="text-2xl font-black font-display drop-shadow-sm">
            황금열쇠 찬스!
          </h2>
        </div>

        {/* Card Content */}
        <div className="p-6 flex flex-col items-center text-center space-y-4">
          <motion.div
            animate={{ scale: [1, 1.15, 1], rotate: [0, 5, -5, 0] }}
            transition={{ repeat: Infinity, duration: 2.5 }}
            className={`w-20 h-20 rounded-2xl p-1 flex items-center justify-center text-4xl shadow-xl border-2 ${
              isInventoryCard
                ? 'bg-gradient-to-br from-purple-500 via-indigo-600 to-purple-800 border-purple-300 shadow-purple-500/30'
                : 'bg-gradient-to-br from-amber-400 to-amber-700 border-amber-300 shadow-amber-500/20'
            }`}
          >
            {card.icon}
          </motion.div>

          <div>
            <div className="flex items-center justify-center gap-1.5 mb-1">
              <span className="text-xs text-amber-400 font-bold tracking-wide uppercase">
                {card.subtitle}
              </span>
              {isInventoryCard && (
                <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-purple-500/30 text-purple-200 border border-purple-400/40">
                  📦 보관 아이템
                </span>
              )}
            </div>
            <h3 className="text-xl font-black text-white font-display mb-2">
              {card.title}
            </h3>
            <p className="text-sm text-slate-300 leading-relaxed px-2 bg-slate-900/60 p-3 rounded-xl border border-amber-500/20">
              {card.description}
            </p>

            {isEscapeCard && (
              <div className="mt-2 text-xs text-purple-300 bg-purple-950/40 p-2.5 rounded-xl border border-purple-500/30 text-left flex items-start gap-2">
                <PackagePlus className="w-4 h-4 text-purple-400 shrink-0 mt-0.5" />
                <span>
                  <strong>인벤토리 보관:</strong> 지금 즉시 소모되지 않으며, 플레이어 인벤토리에 보관됩니다. 추후 무인도에 갇혔을 때 <strong>[탈출권 사용]</strong> 버튼을 눌러 사용할 수 있습니다.
                </span>
              </div>
            )}

            {isFreePassCard && (
              <div className="mt-2 text-xs text-purple-300 bg-purple-950/40 p-2.5 rounded-xl border border-purple-500/30 text-left flex items-start gap-2">
                <PackagePlus className="w-4 h-4 text-purple-400 shrink-0 mt-0.5" />
                <span>
                  <strong>인벤토리 보관:</strong> 지금 즉시 소모되지 않으며, 플레이어 인벤토리에 보관됩니다. 추후 상대방 도시에 도착했을 때 <strong>[통과권 사용 (0원)]</strong> 버튼을 눌러 통행료를 면제받을 수 있습니다.
                </span>
              </div>
            )}
          </div>

          {card.amount && (
            <div className={`text-xl font-black font-num ${
              card.type === 'money_loss' || card.type === 'donation' ? 'text-rose-400' : 'text-amber-400'
            }`}>
              {card.type === 'money_loss' || card.type === 'donation' ? '-' : '+'}{card.amount}만 원
            </div>
          )}
        </div>

        {/* Button */}
        <div className="p-4 bg-slate-950/80 border-t border-amber-500/30">
          <button
            id="golden-key-confirm-button"
            onClick={onConfirm}
            className={`w-full py-3.5 px-4 rounded-xl font-display font-black text-base shadow-lg cursor-pointer flex items-center justify-center gap-2 transition-all ${
              isInventoryCard
                ? 'bg-gradient-to-r from-purple-500 via-indigo-500 to-purple-600 hover:from-purple-400 hover:to-indigo-400 text-white shadow-purple-500/30 border border-purple-300'
                : 'bg-gradient-to-r from-amber-500 via-yellow-400 to-amber-500 hover:from-amber-400 hover:to-yellow-300 text-slate-950 shadow-amber-500/30 border border-amber-200'
            }`}
          >
            {isEscapeCard ? (
              <>
                <PackagePlus className="w-5 h-5" />
                <span>🛶 탈출권 보관함에 넣기</span>
              </>
            ) : isFreePassCard ? (
              <>
                <PackagePlus className="w-5 h-5" />
                <span>🎫 무료 통과권 보관함에 넣기</span>
              </>
            ) : (
              <>
                <Sparkles className="w-5 h-5" />
                <span>카드 효과 적용하기</span>
              </>
            )}
          </button>
        </div>
      </motion.div>
    </div>
  );
};
