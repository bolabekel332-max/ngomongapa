import React, { useEffect, useState } from "react";
import { Check, Cpu, Key, Loader2, Sparkles, X } from "lucide-react";

interface OpenRouterModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedModel: string;
  onSelectModel: (model: string) => void;
}

interface OpenRouterModelOption {
  id: string;
  name: string;
  category: string;
}

export function OpenRouterModal({
  isOpen,
  onClose,
  selectedModel,
  onSelectModel,
}: OpenRouterModalProps) {
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [maskedKey, setMaskedKey] = useState<string | null>(null);
  const [models, setModels] = useState<OpenRouterModelOption[]>([]);
  const [isLoadingModels, setIsLoadingModels] = useState(false);
  const [customModelInput, setCustomModelInput] = useState("");
  const [testStatus, setTestStatus] = useState<"idle" | "testing" | "success" | "error">("idle");
  const [testResultText, setTestResultText] = useState("");

  useEffect(() => {
    if (isOpen) {
      fetch("/api/openrouter/status")
        .then((res) => res.json())
        .then((data) => {
          setHasKey(data.hasKey);
          setMaskedKey(data.maskedKey);
        })
        .catch(() => setHasKey(false));

      setIsLoadingModels(true);
      fetch("/api/openrouter/models")
        .then((res) => res.json())
        .then((data) => {
          if (Array.isArray(data.models)) {
            setModels(data.models);
          }
        })
        .catch(() => {})
        .finally(() => setIsLoadingModels(false));
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleTestConnection = async (modelToTest: string) => {
    setTestStatus("testing");
    setTestResultText("Menghubungi OpenRouter...");
    try {
      const res = await fetch("/api/openrouter/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: modelToTest,
          messages: [{ role: "user", content: "Halo, berikan sapaan sutradara 1 kalimat." }],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Gagal terhubung.");
      }
      const reply = data.choices?.[0]?.message?.content || "Berhasil!";
      setTestStatus("success");
      setTestResultText(reply);
    } catch (err: any) {
      setTestStatus("error");
      setTestResultText(err.message || "Koneksi gagal.");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
      <div className="relative w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl border border-white/[0.12] bg-[#13151A] p-6 text-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-[#E5A93C]/10 text-[#E5A93C]">
              <Cpu className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold font-display">Pengaturan OpenRouter & Model AI</h2>
              <p className="text-xs text-[#9CA3AF]">Pilih model AI dari OpenRouter untuk sutradara & skrip</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-[#9CA3AF] hover:text-white hover:bg-white/[0.06] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Status API Key */}
        <div className="mt-5 p-4 rounded-xl border border-white/[0.08] bg-[#0C0D10]/60">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Key className={`w-4 h-4 ${hasKey ? "text-emerald-400" : "text-amber-400"}`} />
              <span className="text-sm font-medium">Status Kunci API OpenRouter</span>
            </div>
            <span
              className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                hasKey ? "bg-emerald-500/20 text-emerald-300" : "bg-amber-500/20 text-amber-300"
              }`}
            >
              {hasKey ? "Aktif (Terdeteksi)" : "Belum Diatur di Secrets"}
            </span>
          </div>
          {maskedKey && (
            <p className="mt-2 text-xs font-mono text-[#9CA3AF]">
              Kunci aktif: <span className="text-white">{maskedKey}</span>
            </p>
          )}
          {!hasKey && (
            <p className="mt-2 text-xs text-amber-200/80">
              Tambahkan kunci OpenRouter Anda di panel AI Studio Secrets (misal: nama secret <code className="text-white">OPENROUTER_API_KEY</code> atau <code className="text-white">prc</code>).
            </p>
          )}
        </div>

        {/* Model Selection */}
        <div className="mt-6">
          <label className="block text-sm font-semibold text-[#F3F4F6] mb-2">
            Pilih Model OpenRouter
          </label>
          {isLoadingModels ? (
            <div className="flex items-center justify-center py-6 text-[#9CA3AF] text-sm gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#E5A93C]" />
              <span>Memuat daftar model...</span>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2 max-h-56 overflow-y-auto pr-1">
              {models.map((m) => {
                const isSelected = selectedModel === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onSelectModel(m.id)}
                    className={`flex items-center justify-between p-3 rounded-xl border text-left transition-all ${
                      isSelected
                        ? "border-[#E5A93C] bg-[#E5A93C]/10 text-white"
                        : "border-white/[0.08] bg-[#0C0D10]/40 text-[#D1D5DB] hover:bg-white/[0.04]"
                    }`}
                  >
                    <div>
                      <div className="text-sm font-semibold">{m.name}</div>
                      <div className="text-xs font-mono text-[#9CA3AF]">{m.id}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-white/[0.06] text-[#9CA3AF]">
                        {m.category}
                      </span>
                      {isSelected && <Check className="w-4 h-4 text-[#E5A93C]" />}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Custom Slug Input */}
        <div className="mt-4">
          <label className="block text-xs font-medium text-[#9CA3AF] mb-1.5">
            Atau masukkan Slug Model OpenRouter Custom (misal: <code className="text-white">deepseek/deepseek-chat</code>)
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={customModelInput}
              onChange={(e) => setCustomModelInput(e.target.value)}
              placeholder="vendor/model-name"
              className="flex-1 px-3 py-2 rounded-lg bg-[#0C0D10] border border-white/[0.1] text-sm text-white placeholder-[#6B7280] focus:outline-none focus:border-[#E5A93C]"
            />
            <button
              type="button"
              disabled={!customModelInput.trim()}
              onClick={() => {
                const slug = customModelInput.trim();
                onSelectModel(slug);
                setCustomModelInput("");
              }}
              className="px-4 py-2 rounded-lg bg-white/[0.08] text-white text-sm font-medium hover:bg-white/[0.12] disabled:opacity-40 transition-colors"
            >
              Gunakan
            </button>
          </div>
        </div>

        {/* Test Connection Box */}
        <div className="mt-6 pt-5 border-t border-white/[0.08]">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-[#9CA3AF]">Uji Koneksi Model Saat Ini:</span>
            <button
              type="button"
              disabled={!hasKey || testStatus === "testing"}
              onClick={() => handleTestConnection(selectedModel)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E5A93C] text-[#0C0D10] text-xs font-semibold hover:bg-[#F0B84E] disabled:opacity-45 transition-colors"
            >
              {testStatus === "testing" ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Menguji...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Tes Respon Model</span>
                </>
              )}
            </button>
          </div>
          {testStatus !== "idle" && (
            <div
              className={`p-3 rounded-xl text-xs font-mono mt-2 border ${
                testStatus === "success"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                  : testStatus === "error"
                  ? "border-red-500/30 bg-red-500/10 text-red-200"
                  : "border-white/[0.1] bg-[#0C0D10] text-[#9CA3AF]"
              }`}
            >
              {testResultText}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-lg bg-[#E5A93C] text-[#0C0D10] text-sm font-semibold hover:bg-[#F0B84E] transition-colors"
          >
            Simpan & Tutup
          </button>
        </div>
      </div>
    </div>
  );
}
