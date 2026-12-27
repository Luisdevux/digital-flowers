import type {
  CatalogAsset,
  CreateGiftInput,
  GiftArrangement,
  GiftAspectPreset,
  GiftMusic,
  GiftRenderMode,
  GiftResponseDto,
  UserPublicDto,
} from '@digital-flowers/domain';
import {
  captureSceneSnapshot,
  exportSceneVideo,
  type GiftSceneRenderer,
  type TimelineSnapshot,
} from '@digital-flowers/engine';
import {
  Camera,
  Check,
  Copy,
  ExternalLink,
  Film,
  Flower2,
  Heart,
  LogOut,
  Mail,
  Music,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Save,
  Search,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SceneCanvas } from '../../components/SceneCanvas';
import { SpotifyEmbed } from '../../components/SpotifyEmbed';
import { apiClient, ApiClientError, type DynamicCatalog } from '../../core/api-client';
import {
  createInitialGiftDraft,
  extractSpotifyTrackId,
  resolveGiftSceneInput,
} from '../../core/scene-resolver';

type StudioTab = 'bouquet' | 'letter' | 'visual' | 'music' | 'share';

export interface AtelierPageProps {
  readonly user: UserPublicDto;
  readonly onLogout: () => Promise<void>;
}

function assetsOfKind<K extends CatalogAsset['kind']>(
  catalog: DynamicCatalog | null,
  kind: K,
): Array<Extract<CatalogAsset, { kind: K }>> {
  if (catalog === null) return [];
  return catalog.assets.filter(
    (asset): asset is Extract<CatalogAsset, { kind: K }> => asset.kind === kind,
  );
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 5000);
}

export function AtelierPage({ user, onLogout }: AtelierPageProps) {
  const rendererRef = useRef<GiftSceneRenderer | null>(null);
  const [catalog, setCatalog] = useState<DynamicCatalog | null>(null);
  const [gifts, setGifts] = useState<GiftResponseDto[]>([]);
  const [draft, setDraft] = useState<CreateGiftInput | null>(null);
  const [activeGiftId, setActiveGiftId] = useState<string | null>(null);
  const [activeShareToken, setActiveShareToken] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<StudioTab>('bouquet');
  const [playing, setPlaying] = useState(true);
  const [snapshot, setSnapshot] = useState<TimelineSnapshot | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  // Spotify state
  const [spotifyConfigured, setSpotifyConfigured] = useState(false);
  const [spotifyQuery, setSpotifyQuery] = useState('');
  const [spotifyResults, setSpotifyResults] = useState<GiftMusic[]>([]);
  const [spotifySearching, setSpotifySearching] = useState(false);
  const [manualTrackUrl, setManualTrackUrl] = useState('');

  const showToast = useCallback((message: string) => {
    setToast(message);
    setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 3200);
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      apiClient.fetchCatalog(),
      apiClient.listGifts(),
      apiClient.spotifyStatus().catch(() => ({ configured: false, embedOrigin: '' })),
    ])
      .then(([catalogData, savedGifts, spotifyInfo]) => {
        if (cancelled) return;
        setCatalog(catalogData);
        setGifts(savedGifts);
        setSpotifyConfigured(spotifyInfo.configured);
        setDraft(createInitialGiftDraft(catalogData));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Erro ao carregar o ateliê.');
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const sceneInput = useMemo(() => {
    if (draft === null || catalog === null) return null;
    try {
      return resolveGiftSceneInput(draft, catalog);
    } catch {
      return null;
    }
  }, [draft, catalog]);

  const palettes = useMemo(() => assetsOfKind(catalog, 'palette'), [catalog]);
  const wraps = useMemo(() => assetsOfKind(catalog, 'wrap'), [catalog]);
  const ribbons = useMemo(() => assetsOfKind(catalog, 'ribbon'), [catalog]);
  const seals = useMemo(() => assetsOfKind(catalog, 'seal'), [catalog]);
  const glyphSets = useMemo(() => assetsOfKind(catalog, 'glyph_set'), [catalog]);
  const sceneTemplates = useMemo(() => assetsOfKind(catalog, 'scene_template'), [catalog]);

  const handleSnapshot = useCallback((next: TimelineSnapshot) => {
    setSnapshot(next);
  }, []);

  const handleSave = async (): Promise<GiftResponseDto | null> => {
    if (draft === null) return null;
    setSaving(true);
    setError(null);
    try {
      const normalized: CreateGiftInput = {
        ...draft,
        ...(draft.recipientName ? { recipientName: draft.recipientName } : {}),
        bouquet: {
          ...draft.bouquet,
          ...(draft.bouquet.tagText ? { tagText: draft.bouquet.tagText } : {}),
        },
        letter: {
          ...draft.letter,
          pages: draft.letter.pages.filter((p) => p.trim().length > 0),
        },
      };
      if (normalized.letter.pages.length === 0) {
        normalized.letter.pages = ['Com todo meu carinho.'];
      }
      const saved =
        activeGiftId !== null
          ? await apiClient.updateGift(activeGiftId, normalized)
          : await apiClient.createGift(normalized);
      setActiveGiftId(saved.id);
      if (saved.shareToken) {
        setActiveShareToken(saved.shareToken);
      }
      setGifts((prev) => {
        const filtered = prev.filter((item) => item.id !== saved.id);
        return [saved, ...filtered];
      });
      showToast('Presente salvo no ateliê.');
      return saved;
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao salvar presente.');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async (): Promise<void> => {
    const saved = await handleSave();
    if (saved === null) return;
    setSaving(true);
    try {
      const published = await apiClient.publishGift(saved.id);
      setActiveShareToken(published.shareToken ?? null);
      setGifts((prev) => [published, ...prev.filter((item) => item.id !== published.id)]);
      showToast('Link privado gerado com sucesso!');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao publicar presente.');
    } finally {
      setSaving(false);
    }
  };

  const handleLoadGift = (gift: GiftResponseDto): void => {
    setActiveGiftId(gift.id);
    setActiveShareToken(gift.shareToken ?? null);
    setDraft({
      title: gift.title,
      recipientName: gift.recipientName ?? '',
      sceneTemplateSlug: gift.sceneTemplateSlug,
      bouquet: gift.bouquet,
      letter: gift.letter,
      visual: gift.visual,
      music: gift.music,
      accessControl:
        gift.accessControl.mode === 'passcode'
          ? {
              mode: 'passcode',
              promptQuestion: gift.accessControl.promptQuestion ?? '',
              passcode: '',
              maxAttempts: gift.accessControl.maxAttempts ?? 5,
            }
          : { mode: 'link_only' },
    });
    showToast(`Carregado: ${gift.title}`);
  };

  const handleDeleteGift = async (id: string): Promise<void> => {
    try {
      await apiClient.deleteGift(id);
      setGifts((prev) => prev.filter((item) => item.id !== id));
      if (activeGiftId === id) {
        setActiveGiftId(null);
        setActiveShareToken(null);
      }
      showToast('Presente removido.');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao remover presente.');
    }
  };

  const handleSpotifySearch = async (): Promise<void> => {
    const q = spotifyQuery.trim();
    if (q.length === 0) return;
    setSpotifySearching(true);
    setError(null);
    try {
      const items = await apiClient.searchSpotifyTracks(q);
      setSpotifyResults(items);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Erro ao buscar músicas.');
    } finally {
      setSpotifySearching(false);
    }
  };

  const handleAttachManualSpotify = (): void => {
    if (draft === null) return;
    const trackId = extractSpotifyTrackId(manualTrackUrl);
    if (trackId === null) {
      setError('Cole um link válido do Spotify (ex.: https://open.spotify.com/track/...) ou ID de 22 caracteres.');
      return;
    }
    setError(null);
    setDraft({
      ...draft,
      music: {
        provider: 'spotify',
        trackId,
        title: 'Música do Spotify',
        artist: 'Link anexado',
      },
    });
    setManualTrackUrl('');
    showToast('Faixa do Spotify anexada.');
  };

  const handleExportVideo = async (): Promise<void> => {
    const renderer = rendererRef.current;
    if (renderer === null) return;
    setExportProgress(0);
    setPlaying(false);
    try {
      const result = await exportSceneVideo({
        renderer,
        fps: 30,
        onProgress: (ratio) => {
          setExportProgress(ratio);
        },
      });
      const slug = (draft?.title ?? 'digital-flowers').toLowerCase().replace(/[^a-z0-9]+/g, '-');
      downloadBlob(result.blob, `${slug}.${result.extension}`);
      showToast(`Vídeo exportado (${result.extension.toUpperCase()})!`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao exportar vídeo.');
    } finally {
      setExportProgress(null);
    }
  };

  const handleSnapshotExport = async (): Promise<void> => {
    const renderer = rendererRef.current;
    if (renderer === null) return;
    try {
      const png = await captureSceneSnapshot(renderer);
      downloadBlob(png, 'digital-flowers.png');
      showToast('Imagem PNG salva!');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao capturar imagem.');
    }
  };

  const handleCopyShareLink = async (): Promise<void> => {
    if (activeShareToken === null) return;
    const url = `${window.location.origin}/g/${activeShareToken}`;
    await navigator.clipboard.writeText(url);
    setCopiedLink(true);
    showToast('Link copiado para a área de transferência!');
    setTimeout(() => {
      setCopiedLink(false);
    }, 2200);
  };

  if (loading || draft === null || catalog === null) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#050406] text-[#d4bec5]">
        <Flower2 className="mb-3 h-8 w-8 animate-pulse text-[#e8436d]" />
        <p className="font-mono text-xs tracking-widest uppercase">Abrindo a floricultura...</p>
      </div>
    );
  }

  const aspectClass =
    draft.visual.aspectPreset === '9:16'
      ? 'aspect-[9/16] h-[min(78vh,740px)] max-w-full'
      : draft.visual.aspectPreset === '16:9'
        ? 'aspect-[16/9] w-full max-w-4xl'
        : 'aspect-square h-[min(74vh,640px)] max-w-full';

  const shareUrl =
    activeShareToken !== null ? `${window.location.origin}/g/${activeShareToken}` : null;

  const tabs: ReadonlyArray<{ id: StudioTab; label: string; icon: typeof Flower2 }> = [
    { id: 'bouquet', label: 'Buquê', icon: Flower2 },
    { id: 'letter', label: 'Carta', icon: Mail },
    { id: 'visual', label: 'Visual', icon: Sparkles },
    { id: 'music', label: 'Música', icon: Music },
    { id: 'share', label: 'Entrega', icon: Send },
  ];

  return (
    <div className="flex min-h-screen flex-col bg-[#050406] text-[#f5ecee]">
      {/* Header */}
      <header className="flex items-center justify-between border-b border-[#2c2026] bg-[#0c080b]/90 px-4 py-3 backdrop-blur-md sm:px-6">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#e8436d]/40 bg-[#e8436d]/10 text-[#ff9bb3]">
            <Flower2 className="h-5 w-5" />
          </div>
          <div>
            <h1
              className="text-xl leading-none font-semibold"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Digital Flowers
            </h1>
            <p className="mt-0.5 font-mono text-[10px] tracking-widest text-[#9f868f] uppercase">
              Ateliê · {user.displayName}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              void handleSave();
            }}
            className="flex items-center gap-1.5 rounded-xl border border-[#2c2026] bg-[#181116] px-3 py-2 text-xs font-medium text-[#f5ecee] transition hover:border-[#e8436d] disabled:opacity-60"
          >
            <Save className="h-3.5 w-3.5" />
            Salvar
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              void handlePublish();
            }}
            className="flex items-center gap-1.5 rounded-xl bg-[#e8436d] px-3.5 py-2 text-xs font-medium text-white transition hover:bg-[#f0567d] disabled:opacity-60"
          >
            <Send className="h-3.5 w-3.5" />
            Publicar
          </button>
          <button
            type="button"
            onClick={() => {
              void onLogout();
            }}
            title="Sair"
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#2c2026] text-[#b89fa7] transition hover:border-[#e8436d] hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {(error !== null || toast !== null) && (
        <div className="px-4 pt-3 sm:px-6">
          {error !== null && (
            <div className="flex items-center justify-between rounded-xl border border-[#e8436d]/40 bg-[#e8436d]/10 px-4 py-2 text-xs text-[#ffb3c6]">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                }}
                className="ml-4 underline"
              >
                fechar
              </button>
            </div>
          )}
          {toast !== null && (
            <div className="mt-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-200">
              {toast}
            </div>
          )}
        </div>
      )}

      {/* Main Split Workspace */}
      <main className="grid flex-1 grid-cols-1 gap-0 lg:grid-cols-[440px_1fr]">
        {/* Left Control Panel */}
        <aside className="flex flex-col border-b border-[#2c2026] bg-[#0e090c] lg:h-[calc(100vh-61px)] lg:border-r lg:border-b-0">
          <nav className="grid grid-cols-5 border-b border-[#2c2026]">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(tab.id);
                  }}
                  className={`flex flex-col items-center gap-1 py-3 text-[11px] font-medium transition ${
                    active
                      ? 'border-b-2 border-[#e8436d] bg-[#181116] text-[#ff9bb3]'
                      : 'text-[#9f868f] hover:text-[#f5ecee]'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {tab.label}
                </button>
              );
            })}
          </nav>

          <div className="flex-1 space-y-5 overflow-y-auto p-4 sm:p-5">
            {/* TAB: BOUQUET */}
            {activeTab === 'bouquet' && (
              <>
                <section className="space-y-2.5">
                  <h2 className="font-mono text-[11px] tracking-widest text-[#b89fa7] uppercase">
                    Flores no Buquê
                  </h2>
                  {draft.bouquet.items.map((item, index) => {
                    const species = catalog.flowers.find((f) => f.slug === item.flowerSlug);
                    return (
                      <div
                        key={`${item.flowerSlug}-${index}`}
                        className="rounded-xl border border-[#2c2026] bg-[#150e13] p-3"
                      >
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <div>
                            <p className="text-sm font-medium text-[#f5ecee]">
                              {species?.displayName ?? item.flowerSlug}
                            </p>
                            <p className="text-[11px] italic text-[#9f868f]">
                              {species?.botanicalName}
                            </p>
                          </div>
                          {draft.bouquet.items.length > 1 && (
                            <button
                              type="button"
                              onClick={() => {
                                setDraft({
                                  ...draft,
                                  bouquet: {
                                    ...draft.bouquet,
                                    items: draft.bouquet.items.filter((_, idx) => idx !== index),
                                  },
                                });
                              }}
                              className="rounded-lg p-1.5 text-[#9f868f] hover:bg-[#2c2026] hover:text-[#ff9bb3]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="text-[11px] text-[#b89fa7]">
                            Quantidade: {item.quantity}
                            <input
                              type="range"
                              min={1}
                              max={18}
                              value={item.quantity}
                              onChange={(e) => {
                                const qty = Number(e.target.value);
                                const nextItems = draft.bouquet.items.map((it, idx) =>
                                  idx === index ? { ...it, quantity: qty } : it,
                                );
                                setDraft({
                                  ...draft,
                                  bouquet: { ...draft.bouquet, items: nextItems },
                                });
                              }}
                              className="mt-1 w-full accent-[#e8436d]"
                            />
                          </label>
                          <label className="text-[11px] text-[#b89fa7]">
                            Paleta
                            <select
                              value={item.paletteSlug}
                              onChange={(e) => {
                                const nextItems = draft.bouquet.items.map((it, idx) =>
                                  idx === index ? { ...it, paletteSlug: e.target.value } : it,
                                );
                                setDraft({
                                  ...draft,
                                  bouquet: { ...draft.bouquet, items: nextItems },
                                });
                              }}
                              className="mt-1 w-full rounded-lg border border-[#2c2026] bg-[#0a0709] px-2 py-1 text-xs text-[#f5ecee]"
                            >
                              {palettes.map((pal) => (
                                <option key={pal.slug} value={pal.slug}>
                                  {pal.displayName}
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </section>

                <section className="space-y-2.5">
                  <h2 className="font-mono text-[11px] tracking-widest text-[#b89fa7] uppercase">
                    Adicionar Flor do Catálogo ({catalog.flowers.length})
                  </h2>
                  <div className="grid grid-cols-2 gap-2">
                    {catalog.flowers.map((flower) => (
                      <button
                        key={flower.slug}
                        type="button"
                        onClick={() => {
                          if (draft.bouquet.items.length >= 12) return;
                          const palSlug =
                            flower.defaultPaletteSlugs[0] ?? palettes[0]?.slug ?? 'velvet-crimson';
                          setDraft({
                            ...draft,
                            bouquet: {
                              ...draft.bouquet,
                              items: [
                                ...draft.bouquet.items,
                                {
                                  flowerSlug: flower.slug,
                                  quantity: 2,
                                  paletteSlug: palSlug,
                                  scale: 1,
                                },
                              ],
                            },
                          });
                        }}
                        className="flex flex-col items-start rounded-xl border border-[#2c2026] bg-[#130d11] p-2.5 text-left transition hover:border-[#e8436d]/60"
                      >
                        <div className="flex w-full items-center justify-between">
                          <span className="text-xs font-medium text-[#f5ecee]">
                            {flower.displayName}
                          </span>
                          <Plus className="h-3.5 w-3.5 text-[#ff9bb3]" />
                        </div>
                        <span className="mt-1 line-clamp-2 text-[10px] text-[#9f868f]">
                          {flower.meaning}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>

                <section className="grid grid-cols-2 gap-3">
                  <label className="text-xs text-[#d4bec5]">
                    Arranjo
                    <select
                      value={draft.bouquet.arrangement}
                      onChange={(e) => {
                        setDraft({
                          ...draft,
                          bouquet: {
                            ...draft.bouquet,
                            arrangement: e.target.value as GiftArrangement,
                          },
                        });
                      }}
                      className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-xs text-[#f5ecee]"
                    >
                      <option value="spiral-classic">Espiral Clássico</option>
                      <option value="dome">Domo Cheio</option>
                      <option value="cascade">Cascata</option>
                      <option value="single-stem">Flor Solitária</option>
                    </select>
                  </label>
                  <label className="text-xs text-[#d4bec5]">
                    Embrulho
                    <select
                      value={draft.bouquet.wrapSlug}
                      onChange={(e) => {
                        setDraft({
                          ...draft,
                          bouquet: { ...draft.bouquet, wrapSlug: e.target.value },
                        });
                      }}
                      className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-xs text-[#f5ecee]"
                    >
                      {wraps.map((wrap) => (
                        <option key={wrap.slug} value={wrap.slug}>
                          {wrap.displayName}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-xs text-[#d4bec5]">
                    Laço
                    <select
                      value={draft.bouquet.ribbonSlug}
                      onChange={(e) => {
                        setDraft({
                          ...draft,
                          bouquet: { ...draft.bouquet, ribbonSlug: e.target.value },
                        });
                      }}
                      className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-xs text-[#f5ecee]"
                    >
                      {ribbons.map((ribbon) => (
                        <option key={ribbon.slug} value={ribbon.slug}>
                          {ribbon.displayName}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-xs text-[#d4bec5]">
                    Texto da Tag
                    <input
                      type="text"
                      maxLength={40}
                      value={draft.bouquet.tagText ?? ''}
                      onChange={(e) => {
                        setDraft({
                          ...draft,
                          bouquet: { ...draft.bouquet, tagText: e.target.value },
                        });
                      }}
                      placeholder="para você"
                      className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-xs text-[#f5ecee]"
                    />
                  </label>
                </section>
              </>
            )}

            {/* TAB: LETTER */}
            {activeTab === 'letter' && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <label className="text-xs text-[#d4bec5]">
                    Cor do Envelope
                    <input
                      type="color"
                      value={draft.letter.envelopeColor}
                      onChange={(e) => {
                        setDraft({
                          ...draft,
                          letter: { ...draft.letter, envelopeColor: e.target.value },
                        });
                      }}
                      className="mt-1 h-9 w-full cursor-pointer rounded-lg border border-[#2c2026] bg-[#0a0709] p-1"
                    />
                  </label>
                  <label className="text-xs text-[#d4bec5]">
                    Lacre de Cera
                    <select
                      value={draft.letter.sealSlug}
                      onChange={(e) => {
                        setDraft({
                          ...draft,
                          letter: { ...draft.letter, sealSlug: e.target.value },
                        });
                      }}
                      className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-xs text-[#f5ecee]"
                    >
                      {seals.map((seal) => (
                        <option key={seal.slug} value={seal.slug}>
                          {seal.displayName}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="block text-xs text-[#d4bec5]">
                  Frase de abertura
                  <input
                    type="text"
                    maxLength={120}
                    value={draft.letter.openingLine ?? ''}
                    onChange={(e) => {
                      setDraft({
                        ...draft,
                        letter: { ...draft.letter, openingLine: e.target.value },
                      });
                    }}
                    placeholder="Flores reais murcham. Estas não."
                    className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-xs text-[#f5ecee]"
                  />
                </label>

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[11px] tracking-widest text-[#b89fa7] uppercase">
                      Páginas da Carta ({draft.letter.pages.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (draft.letter.pages.length >= 12) return;
                        setDraft({
                          ...draft,
                          letter: {
                            ...draft.letter,
                            pages: [...draft.letter.pages, 'Mais uma página para você...'],
                          },
                        });
                      }}
                      className="flex items-center gap-1 rounded-lg border border-[#2c2026] px-2 py-1 text-[11px] text-[#ff9bb3] hover:border-[#e8436d]"
                    >
                      <Plus className="h-3 w-3" /> Página
                    </button>
                  </div>
                  {draft.letter.pages.map((page, index) => (
                    <div key={index} className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-[#9f868f]">
                        <span>Página {index + 1}</span>
                        {draft.letter.pages.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              setDraft({
                                ...draft,
                                letter: {
                                  ...draft.letter,
                                  pages: draft.letter.pages.filter((_, i) => i !== index),
                                },
                              });
                            }}
                            className="text-[#ff9bb3] hover:underline"
                          >
                            remover
                          </button>
                        )}
                      </div>
                      <textarea
                        rows={4}
                        maxLength={1200}
                        value={page}
                        onChange={(e) => {
                          const nextPages = draft.letter.pages.map((p, i) =>
                            i === index ? e.target.value : p,
                          );
                          setDraft({
                            ...draft,
                            letter: { ...draft.letter, pages: nextPages },
                          });
                        }}
                        className="w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-xs text-[#f5ecee] outline-none focus:border-[#e8436d]"
                      />
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <label className="text-xs text-[#d4bec5]">
                    Frase final
                    <input
                      type="text"
                      maxLength={120}
                      value={draft.letter.closingLine ?? ''}
                      onChange={(e) => {
                        setDraft({
                          ...draft,
                          letter: { ...draft.letter, closingLine: e.target.value },
                        });
                      }}
                      className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-xs text-[#f5ecee]"
                    />
                  </label>
                  <label className="text-xs text-[#d4bec5]">
                    Assinatura
                    <input
                      type="text"
                      maxLength={80}
                      value={draft.letter.signature ?? ''}
                      onChange={(e) => {
                        setDraft({
                          ...draft,
                          letter: { ...draft.letter, signature: e.target.value },
                        });
                      }}
                      placeholder="Seu nome"
                      className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-xs text-[#f5ecee]"
                    />
                  </label>
                </div>

                <label className="block text-xs text-[#d4bec5]">
                  Velocidade de digitação: {draft.letter.typewriterSpeedMs}ms/caractere
                  <input
                    type="range"
                    min={15}
                    max={140}
                    value={draft.letter.typewriterSpeedMs}
                    onChange={(e) => {
                      setDraft({
                        ...draft,
                        letter: { ...draft.letter, typewriterSpeedMs: Number(e.target.value) },
                      });
                    }}
                    className="mt-1 w-full accent-[#e8436d]"
                  />
                </label>
              </div>
            )}

            {/* TAB: VISUAL */}
            {activeTab === 'visual' && (
              <div className="space-y-4">
                <label className="block text-xs text-[#d4bec5]">
                  Experiência / Cena
                  <select
                    value={draft.sceneTemplateSlug}
                    onChange={(e) => {
                      setDraft({ ...draft, sceneTemplateSlug: e.target.value });
                    }}
                    className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-xs text-[#f5ecee]"
                  >
                    {sceneTemplates.map((tpl) => (
                      <option key={tpl.slug} value={tpl.slug}>
                        {tpl.displayName}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="grid grid-cols-2 gap-3">
                  <label className="text-xs text-[#d4bec5]">
                    Modo Gráfico
                    <select
                      value={draft.visual.renderMode}
                      onChange={(e) => {
                        setDraft({
                          ...draft,
                          visual: {
                            ...draft.visual,
                            renderMode: e.target.value as GiftRenderMode,
                          },
                        });
                      }}
                      className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-xs text-[#f5ecee]"
                    >
                      <option value="ascii-3d">ASCII 3D</option>
                      <option value="particles">Partículas</option>
                      <option value="hybrid">Híbrido (ASCII + Glow)</option>
                    </select>
                  </label>

                  <label className="text-xs text-[#d4bec5]">
                    Formato
                    <select
                      value={draft.visual.aspectPreset}
                      onChange={(e) => {
                        setDraft({
                          ...draft,
                          visual: {
                            ...draft.visual,
                            aspectPreset: e.target.value as GiftAspectPreset,
                          },
                        });
                      }}
                      className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-xs text-[#f5ecee]"
                    >
                      <option value="9:16">9:16 (Reels / Celular)</option>
                      <option value="1:1">1:1 (Quadrado)</option>
                      <option value="16:9">16:9 (Desktop)</option>
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <label className="text-xs text-[#d4bec5]">
                    Paleta Global
                    <select
                      value={draft.visual.paletteSlug}
                      onChange={(e) => {
                        setDraft({
                          ...draft,
                          visual: { ...draft.visual, paletteSlug: e.target.value },
                        });
                      }}
                      className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-xs text-[#f5ecee]"
                    >
                      {palettes.map((pal) => (
                        <option key={pal.slug} value={pal.slug}>
                          {pal.displayName}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-xs text-[#d4bec5]">
                    Conjunto ASCII
                    <select
                      value={draft.visual.glyphSetSlug}
                      onChange={(e) => {
                        setDraft({
                          ...draft,
                          visual: { ...draft.visual, glyphSetSlug: e.target.value },
                        });
                      }}
                      className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-xs text-[#f5ecee]"
                    >
                      {glyphSets.map((gs) => (
                        <option key={gs.slug} value={gs.slug}>
                          {gs.displayName}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="block text-xs text-[#d4bec5]">
                  Caracteres personalizados (ex.: nome dela para desenhar as pétalas)
                  <input
                    type="text"
                    maxLength={120}
                    value={draft.visual.customGlyphText ?? ''}
                    onChange={(e) => {
                      setDraft({
                        ...draft,
                        visual: { ...draft.visual, customGlyphText: e.target.value },
                      });
                    }}
                    placeholder="Opcional — ex.: amo voce"
                    className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 font-mono text-xs text-[#f5ecee]"
                  />
                </label>

                <label className="block text-xs text-[#d4bec5]">
                  Intensidade de pétalas flutuantes: {draft.visual.particleIntensity.toFixed(1)}
                  <input
                    type="range"
                    min={0.2}
                    max={2}
                    step={0.1}
                    value={draft.visual.particleIntensity}
                    onChange={(e) => {
                      setDraft({
                        ...draft,
                        visual: {
                          ...draft.visual,
                          particleIntensity: Number(e.target.value),
                        },
                      });
                    }}
                    className="mt-1 w-full accent-[#e8436d]"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#2c2026] bg-[#150e13] px-4 py-3">
                  <div>
                    <p className="text-xs font-medium text-[#f5ecee]">Painel de Código Vivo</p>
                    <p className="text-[11px] text-[#9f868f]">
                      Mostra o código dinâmico da cena rolando no rodapé
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.visual.showLiveCode}
                    onChange={(e) => {
                      setDraft({
                        ...draft,
                        visual: { ...draft.visual, showLiveCode: e.target.checked },
                      });
                    }}
                    className="h-4 w-4 accent-[#e8436d]"
                  />
                </label>
              </div>
            )}

            {/* TAB: MUSIC */}
            {activeTab === 'music' && (
              <div className="space-y-4">
                {draft.music !== null && draft.music !== undefined && (
                  <div className="space-y-2 rounded-xl border border-[#e8436d]/30 bg-[#181016] p-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-xs font-medium text-[#f5ecee]">{draft.music.title}</p>
                        <p className="text-[11px] text-[#b89fa7]">{draft.music.artist}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setDraft({ ...draft, music: null });
                        }}
                        className="text-xs text-[#ff9bb3] hover:underline"
                      >
                        remover
                      </button>
                    </div>
                    <SpotifyEmbed trackId={draft.music.trackId} compact={true} />
                  </div>
                )}

                <div className="space-y-2">
                  <h2 className="font-mono text-[11px] tracking-widest text-[#b89fa7] uppercase">
                    Buscar no Spotify
                  </h2>
                  {!spotifyConfigured && (
                    <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
                      As credenciais do Spotify ainda não estão configuradas no servidor — você já
                      pode colar o link de qualquer faixa abaixo!
                    </p>
                  )}
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={spotifyQuery}
                      onChange={(e) => {
                        setSpotifyQuery(e.target.value);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          void handleSpotifySearch();
                        }
                      }}
                      placeholder="Ex.: Golden Hour, All of Me..."
                      className="flex-1 rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-xs text-[#f5ecee]"
                    />
                    <button
                      type="button"
                      disabled={!spotifyConfigured || spotifySearching}
                      onClick={() => {
                        void handleSpotifySearch();
                      }}
                      className="flex items-center gap-1 rounded-xl bg-[#e8436d] px-3 py-2 text-xs font-medium text-white disabled:opacity-40"
                    >
                      <Search className="h-3.5 w-3.5" />
                      Buscar
                    </button>
                  </div>

                  <div className="space-y-2">
                    {spotifyResults.map((track) => (
                      <button
                        key={track.trackId}
                        type="button"
                        onClick={() => {
                          setDraft({ ...draft, music: track });
                          showToast(`Trilha selecionada: ${track.title}`);
                        }}
                        className="flex w-full items-center gap-3 rounded-xl border border-[#2c2026] bg-[#140e12] p-2 text-left transition hover:border-[#e8436d]"
                      >
                        {track.albumArtUrl ? (
                          <img
                            src={track.albumArtUrl}
                            alt={track.title}
                            className="h-10 w-10 rounded-lg object-cover"
                          />
                        ) : (
                          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#231820] text-[#ff9bb3]">
                            <Music className="h-4 w-4" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-[#f5ecee]">
                            {track.title}
                          </p>
                          <p className="truncate text-[11px] text-[#9f868f]">{track.artist}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2 border-t border-[#2c2026] pt-4">
                  <h2 className="font-mono text-[11px] tracking-widest text-[#b89fa7] uppercase">
                    Ou colar link/ID do Spotify
                  </h2>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={manualTrackUrl}
                      onChange={(e) => {
                        setManualTrackUrl(e.target.value);
                      }}
                      placeholder="https://open.spotify.com/track/..."
                      className="flex-1 rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-xs text-[#f5ecee]"
                    />
                    <button
                      type="button"
                      onClick={handleAttachManualSpotify}
                      className="rounded-xl border border-[#2c2026] bg-[#181116] px-3 py-2 text-xs text-[#f5ecee] hover:border-[#e8436d]"
                    >
                      Anexar
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* TAB: SHARE & SAVED GIFTS */}
            {activeTab === 'share' && (
              <div className="space-y-5">
                <div className="space-y-3">
                  <label className="block text-xs text-[#d4bec5]">
                    Título do Presente
                    <input
                      type="text"
                      maxLength={120}
                      value={draft.title}
                      onChange={(e) => {
                        setDraft({ ...draft, title: e.target.value });
                      }}
                      className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-xs text-[#f5ecee]"
                    />
                  </label>
                  <label className="block text-xs text-[#d4bec5]">
                    Para quem é (nome)
                    <input
                      type="text"
                      maxLength={80}
                      value={draft.recipientName ?? ''}
                      onChange={(e) => {
                        setDraft({ ...draft, recipientName: e.target.value });
                      }}
                      placeholder="Ex.: Amor"
                      className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-xs text-[#f5ecee]"
                    />
                  </label>

                  <label className="block text-xs text-[#d4bec5]">
                    Privacidade do Link
                    <select
                      value={draft.accessControl.mode}
                      onChange={(e) => {
                        const mode = e.target.value as 'link_only' | 'passcode';
                        setDraft({
                          ...draft,
                          accessControl:
                            mode === 'passcode'
                              ? {
                                  mode: 'passcode',
                                  promptQuestion: 'Onde foi nosso primeiro encontro?',
                                  passcode: '',
                                  maxAttempts: 5,
                                }
                              : { mode: 'link_only' },
                        });
                      }}
                      className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-xs text-[#f5ecee]"
                    >
                      <option value="link_only">Acesso direto pelo link secreto</option>
                      <option value="passcode">Protegido por pergunta secreta / PIN</option>
                    </select>
                  </label>

                  {draft.accessControl.mode === 'passcode' && (
                    <div className="space-y-2.5 rounded-xl border border-[#2c2026] bg-[#140e12] p-3">
                      <label className="block text-xs text-[#d4bec5]">
                        Pergunta secreta
                        <input
                          type="text"
                          value={draft.accessControl.promptQuestion}
                          onChange={(e) => {
                            if (draft.accessControl.mode !== 'passcode') return;
                            setDraft({
                              ...draft,
                              accessControl: {
                                ...draft.accessControl,
                                promptQuestion: e.target.value,
                              },
                            });
                          }}
                          className="mt-1 w-full rounded-lg border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-xs text-[#f5ecee]"
                        />
                      </label>
                      <label className="block text-xs text-[#d4bec5]">
                        Resposta / PIN
                        <input
                          type="text"
                          value={draft.accessControl.passcode}
                          onChange={(e) => {
                            if (draft.accessControl.mode !== 'passcode') return;
                            setDraft({
                              ...draft,
                              accessControl: {
                                ...draft.accessControl,
                                passcode: e.target.value,
                              },
                            });
                          }}
                          placeholder="Mínimo 2 caracteres"
                          className="mt-1 w-full rounded-lg border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-xs text-[#f5ecee]"
                        />
                      </label>
                    </div>
                  )}
                </div>

                {shareUrl !== null && (
                  <div className="space-y-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
                    <p className="flex items-center gap-1.5 text-xs font-medium text-emerald-200">
                      <Heart className="h-3.5 w-3.5 fill-current" /> Link pronto para enviar
                    </p>
                    <p className="truncate font-mono text-[11px] text-[#e8f5ee]">{shareUrl}</p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          void handleCopyShareLink();
                        }}
                        className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600/80 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
                      >
                        {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedLink ? 'Copiado!' : 'Copiar Link'}
                      </button>
                      <a
                        href={shareUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1 rounded-lg border border-emerald-500/40 px-3 py-1.5 text-xs text-emerald-100 hover:bg-emerald-500/20"
                      >
                        <ExternalLink className="h-3.5 w-3.5" /> Abrir
                      </a>
                    </div>
                  </div>
                )}

                <div className="space-y-2 border-t border-[#2c2026] pt-4">
                  <div className="flex items-center justify-between">
                    <h2 className="font-mono text-[11px] tracking-widest text-[#b89fa7] uppercase">
                      Presentes Salvos ({gifts.length})
                    </h2>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveGiftId(null);
                        setActiveShareToken(null);
                        setDraft(createInitialGiftDraft(catalog));
                      }}
                      className="text-[11px] text-[#ff9bb3] hover:underline"
                    >
                      + novo
                    </button>
                  </div>
                  {gifts.length === 0 ? (
                    <p className="text-xs text-[#8f767f]">Nenhum presente salvo ainda.</p>
                  ) : (
                    <div className="space-y-2">
                      {gifts.map((gift) => (
                        <div
                          key={gift.id}
                          className={`flex items-center justify-between rounded-xl border p-2.5 ${
                            activeGiftId === gift.id
                              ? 'border-[#e8436d] bg-[#1a1116]'
                              : 'border-[#2c2026] bg-[#130d11]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              handleLoadGift(gift);
                            }}
                            className="min-w-0 flex-1 text-left"
                          >
                            <p className="truncate text-xs font-medium text-[#f5ecee]">
                              {gift.title}
                            </p>
                            <p className="font-mono text-[10px] text-[#9f868f]">
                              {gift.status} · aberturas: {gift.metrics.openedCount}
                            </p>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void handleDeleteGift(gift.id);
                            }}
                            className="ml-2 rounded-lg p-1.5 text-[#9f868f] hover:bg-[#2c2026] hover:text-[#ff9bb3]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* Right Live Preview Stage */}
        <section className="flex flex-col items-center justify-center gap-4 bg-[#070508] p-4 sm:p-6">
          {sceneInput !== null && (
            <div className={`relative overflow-hidden rounded-2xl border border-[#2c2026] shadow-[0_0_80px_rgba(232,67,109,0.12)] ${aspectClass}`}>
              <SceneCanvas
                sceneInput={sceneInput}
                playing={playing}
                rendererRef={rendererRef}
                onSnapshot={handleSnapshot}
                className="h-full w-full"
              />
            </div>
          )}

          {/* Playback & Export Bar */}
          <div className="flex w-full max-w-2xl flex-wrap items-center gap-3 rounded-2xl border border-[#2c2026] bg-[#120c10]/90 px-4 py-3 backdrop-blur-md">
            <button
              type="button"
              onClick={() => {
                setPlaying((prev) => !prev);
              }}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#e8436d] text-white transition hover:bg-[#f0567d]"
              title={playing ? 'Pausar' : 'Reproduzir'}
            >
              {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => {
                rendererRef.current?.reset();
              }}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-[#2c2026] text-[#d4bec5] hover:border-[#e8436d]"
              title="Reiniciar"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>

            <div className="flex min-w-[140px] flex-1 flex-col gap-1">
              <input
                type="range"
                min={0}
                max={snapshot?.totalDurationSeconds ?? 18}
                step={0.05}
                value={snapshot?.elapsedSeconds ?? 0}
                onChange={(e) => {
                  rendererRef.current?.seek(Number(e.target.value));
                }}
                className="w-full accent-[#e8436d]"
              />
              <div className="flex justify-between font-mono text-[10px] text-[#9f868f]">
                <span className="uppercase">{snapshot?.stage ?? 'sealed'}</span>
                <span>{snapshot?.glyphCount.toLocaleString('pt-BR') ?? 0} glifos</span>
              </div>
            </div>

            <button
              type="button"
              disabled={exportProgress !== null}
              onClick={() => {
                void handleSnapshotExport();
              }}
              className="flex items-center gap-1.5 rounded-xl border border-[#2c2026] bg-[#181116] px-3 py-1.5 text-xs text-[#f5ecee] hover:border-[#e8436d] disabled:opacity-50"
            >
              <Camera className="h-3.5 w-3.5" />
              PNG
            </button>
            <button
              type="button"
              disabled={exportProgress !== null}
              onClick={() => {
                void handleExportVideo();
              }}
              className="flex items-center gap-1.5 rounded-xl border border-[#e8436d]/50 bg-[#e8436d]/15 px-3 py-1.5 text-xs font-medium text-[#ffb3c6] hover:bg-[#e8436d]/25 disabled:opacity-50"
            >
              <Film className="h-3.5 w-3.5" />
              {exportProgress !== null
                ? `${Math.round(exportProgress * 100)}%`
                : 'Exportar Vídeo'}
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}
