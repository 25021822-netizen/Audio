import { RotateCcw } from 'lucide-react';
import { EQ_FREQUENCIES, EQ_PRESETS } from '../types/music';

interface EqualizerPanelProps {
  gains: [number, number, number, number, number];
  activePresetId: string;
  onSelectPreset: (presetId: string) => void;
  onChangeBand: (index: number, value: number) => void;
  onReset: () => void;
}

export function EqualizerPanel({
  gains,
  activePresetId,
  onSelectPreset,
  onChangeBand,
  onReset,
}: EqualizerPanelProps) {
  return (
    <section
      aria-label="Bộ chỉnh âm 5 dải tần"
      className="bg-[#16181D] border border-white/[0.08] rounded-xl p-6 space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-[#F4F4F5] font-display">
            Bộ chỉnh âm phòng thu
          </h2>
          <p className="text-sm text-[#9CA3AF] mt-0.5">
            Tinh chỉnh 5 dải tần trực tiếp trên luồng âm thanh đang phát
          </p>
        </div>

        <button
          type="button"
          onClick={onReset}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#D1D5DB] bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C]"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Đặt lại phẳng
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Cấu hình âm thanh nhanh">
        {EQ_PRESETS.map((preset) => {
          const isActive = activePresetId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onSelectPreset(preset.id)}
              className={`px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] ${
                isActive
                  ? 'bg-[#E5A93C] text-[#0E0F12] font-semibold'
                  : 'bg-[#1D2027] text-[#D1D5DB] hover:bg-white/[0.08] border border-white/[0.06]'
              }`}
            >
              {preset.name}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-5 gap-4 pt-2 border-t border-white/[0.06]">
        {EQ_FREQUENCIES.map((band, index) => {
          const val = gains[index] ?? 0;
          const pct = ((val + 12) / 24) * 100;
          return (
            <div
              key={band.freq}
              className="flex sm:flex-col items-center justify-between gap-3 py-2 sm:py-3 px-3 sm:px-2 bg-[#111317] border border-white/[0.05] rounded-lg"
            >
              <span className="text-xs font-medium text-[#9CA3AF] w-16 sm:w-auto text-left sm:text-center whitespace-nowrap">
                {band.label}
              </span>

              <div className="flex-1 sm:w-full flex items-center justify-center px-2">
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={val}
                  aria-label={`Dải tần ${band.label}`}
                  onChange={(e) => onChangeBand(index, parseFloat(e.target.value))}
                  style={{
                    background: `linear-gradient(to right, #E5A93C 0%, #E5A93C ${pct}%, rgba(255,255,255,0.12) ${pct}%, rgba(255,255,255,0.12) 100%)`,
                    height: '4px',
                    borderRadius: '9999px',
                  }}
                  className="studio-range w-full"
                />
              </div>

              <span className="font-mono-tabular text-xs text-[#F4F4F5] w-14 sm:w-auto text-right sm:text-center whitespace-nowrap">
                {val > 0 ? `+${val.toFixed(1)}` : val.toFixed(1)} dB
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
