import type {
  CatalogAsset,
  CreateGiftInput,
  FlowerSpecies,
  GiftAnimationConfig,
  GiftArrangement,
  GiftAsciiDensity,
  GiftAspectPreset,
  GiftBackgroundPreset,
  GiftBloomStyle,
  GiftButterflyMode,
  GiftCameraChoreography,
  GiftIntroStyle,
  GiftMusic,
  GiftRenderMode,
  GiftResponseDto,
  UserPublicDto,
} from '@digital-flowers/domain';
import {
  captureSceneSnapshot,
  exportSceneVideo,
  resolveEffectiveSceneConfig,
  type GiftSceneInput,
  type GiftSceneRenderer,
  type TimelineSnapshot,
} from '@digital-flowers/engine';
import {
  Camera,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Film,
  Flower2,
  FlaskConical,
  Heart,
  LogOut,
  Mail,
  Maximize2,
  MessageCircle,
  Minimize2,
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
import { buildQrSvgBlob, QrCodeSvg } from '../../components/QrCodeSvg';
import { MusicSnippetPicker } from '../../components/MusicSnippetPicker';
import { SceneCanvas } from '../../components/SceneCanvas';
import { SpotifyEmbed } from '../../components/SpotifyEmbed';
import { apiClient, ApiClientError, type DynamicCatalog } from '../../core/api-client';
import {
  createInitialGiftDraft,
  extractSpotifyTrackId,
  resolveGiftSceneInput,
} from '../../core/scene-resolver';
import { CatalogLabPanel } from './CatalogLabPanel';

type StudioTab = 'bouquet' | 'letter' | 'visual' | 'music' | 'catalog' | 'share';
type StageViewportMode = 'fill' | '9:16' | '1:1' | '16:9';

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

interface PresetDef {
  readonly label: string;
  readonly arrangement: GiftArrangement;
  readonly paletteSlug: string;
  readonly wrapSlug: string;
  readonly ribbonSlug: string;
  readonly sceneTemplateSlug?: string;
  readonly items: ReadonlyArray<{ flowerSlug: string; quantity: number; paletteSlug: string }>;
}

const BOUQUET_PRESETS: readonly PresetDef[] = [
  {
    label: 'Rosas Clássicas',
    arrangement: 'spiral-classic',
    paletteSlug: 'velvet-crimson',
    wrapSlug: 'translucent-veil',
    ribbonSlug: 'cream-satin',
    sceneTemplateSlug: 'bouquet-with-letter',
    items: [
      { flowerSlug: 'classic-rose', quantity: 7, paletteSlug: 'velvet-crimson' },
      { flowerSlug: 'blush-peony', quantity: 2, paletteSlug: 'blush-pink' },
    ],
  },
  {
    label: 'Lírios & Rosas + Morpho',
    arrangement: 'spiral-classic',
    paletteSlug: 'blush-pink',
    wrapSlug: 'blush-silk',
    ribbonSlug: 'cream-satin',
    sceneTemplateSlug: 'cinema-close-up',
    items: [
      { flowerSlug: 'stargazer-lily', quantity: 3, paletteSlug: 'blush-pink' },
      { flowerSlug: 'classic-rose', quantity: 5, paletteSlug: 'velvet-crimson' },
      { flowerSlug: 'babys-breath', quantity: 2, paletteSlug: 'champagne-ivory' },
    ],
  },
  {
    label: 'Nuvem Bridal + Borboletas',
    arrangement: 'dome',
    paletteSlug: 'champagne-ivory',
    wrapSlug: 'translucent-veil',
    ribbonSlug: 'champagne-satin',
    sceneTemplateSlug: 'butterfly-bouquet',
    items: [
      { flowerSlug: 'babys-breath', quantity: 8, paletteSlug: 'champagne-ivory' },
      { flowerSlug: 'classic-rose', quantity: 3, paletteSlug: 'moonlight-white' },
    ],
  },
  {
    label: 'Jardim de Lírios',
    arrangement: 'dome',
    paletteSlug: 'blush-pink',
    wrapSlug: 'minimal-sleeve',
    ribbonSlug: 'linen-twine',
    sceneTemplateSlug: 'garden-breeze',
    items: [
      { flowerSlug: 'stargazer-lily', quantity: 5, paletteSlug: 'blush-pink' },
    ],
  },
  {
    label: 'Lírio-Aranha Luar',
    arrangement: 'dome',
    paletteSlug: 'scarlet-ember',
    wrapSlug: 'midnight-layer',
    ribbonSlug: 'velvet-burgundy',
    sceneTemplateSlug: 'spider-lily-moonlight',
    items: [
      { flowerSlug: 'open-spider-lily', quantity: 2, paletteSlug: 'scarlet-ember' },
      { flowerSlug: 'red-spider-lily', quantity: 2, paletteSlug: 'scarlet-ember' },
    ],
  },
  {
    label: 'Carta + Borboletas + Coração',
    arrangement: 'spiral-classic',
    paletteSlug: 'blush-pink',
    wrapSlug: 'blush-silk',
    ribbonSlug: 'champagne-satin',
    sceneTemplateSlug: 'letter-butterflies-bouquet',
    items: [
      { flowerSlug: 'classic-rose', quantity: 5, paletteSlug: 'blush-pink' },
      { flowerSlug: 'babys-breath', quantity: 3, paletteSlug: 'champagne-ivory' },
      { flowerSlug: 'blush-peony', quantity: 2, paletteSlug: 'moonlight-white' },
    ],
  },
  {
    label: 'Hortênsia & Lótus Imperial',
    arrangement: 'dome',
    paletteSlug: 'sapphire-mist',
    wrapSlug: 'translucent-veil',
    ribbonSlug: 'cream-satin',
    sceneTemplateSlug: 'bouquet-showcase',
    items: [
      { flowerSlug: 'blue-hydrangea', quantity: 3, paletteSlug: 'sapphire-mist' },
      { flowerSlug: 'lotus-blossom', quantity: 2, paletteSlug: 'blush-pink' },
      { flowerSlug: 'babys-breath', quantity: 2, paletteSlug: 'moonlight-white' },
    ],
  },
  {
    label: 'Sol & Campo',
    arrangement: 'dome',
    paletteSlug: 'sunlit-gold',
    wrapSlug: 'kraft-artisan',
    ribbonSlug: 'linen-twine',
    sceneTemplateSlug: 'bouquet-showcase',
    items: [
      { flowerSlug: 'golden-sunflower', quantity: 3, paletteSlug: 'sunlit-gold' },
      { flowerSlug: 'meadow-daisy', quantity: 5, paletteSlug: 'moonlight-white' },
    ],
  },
];

export function AtelierPage({ user, onLogout }: AtelierPageProps) {
  const rendererRef = useRef<GiftSceneRenderer | null>(null);
  const [catalog, setCatalog] = useState<DynamicCatalog | null>(null);
  const [gifts, setGifts] = useState<GiftResponseDto[]>([]);
  const [draft, setDraft] = useState<CreateGiftInput | null>(null);
  const [activeGiftId, setActiveGiftId] = useState<string | null>(null);
  const [activeShareToken, setActiveShareToken] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<StudioTab>('bouquet');
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [viewportMode, setViewportMode] = useState<StageViewportMode>('fill');
  const [simulateSeal, setSimulateSeal] = useState(false);
  const [simOpened, setSimOpened] = useState(false);
  const [showSpotifyWidget, setShowSpotifyWidget] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [snapshot, setSnapshot] = useState<TimelineSnapshot | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showPasscode, setShowPasscode] = useState(false);

  // Live preview override when editing a flower inside Catalog Lab
  const [labPreview, setLabPreview] = useState<{
    species: FlowerSpecies;
    paletteSlug: string;
  } | null>(null);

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

  const palettes = useMemo(() => assetsOfKind(catalog, 'palette'), [catalog]);
  const wraps = useMemo(() => assetsOfKind(catalog, 'wrap'), [catalog]);
  const ribbons = useMemo(() => assetsOfKind(catalog, 'ribbon'), [catalog]);
  const seals = useMemo(() => assetsOfKind(catalog, 'seal'), [catalog]);
  const glyphSets = useMemo(() => assetsOfKind(catalog, 'glyph_set'), [catalog]);
  const sceneTemplates = useMemo(() => assetsOfKind(catalog, 'scene_template'), [catalog]);

  const sceneInput = useMemo(() => {
    if (draft === null || catalog === null) return null;
    try {
      if (activeTab === 'catalog' && labPreview !== null) {
        const pal =
          palettes.find((p) => p.slug === labPreview.paletteSlug)?.config ?? palettes[0]?.config;
        const singleTemplate =
          sceneTemplates.find((s) => s.slug === 'bouquet-showcase')?.config ??
          sceneTemplates[0]?.config;
        const wrap = wraps[0]?.config;
        const ribbon = ribbons[0]?.config;
        const seal = seals[0]?.config;
        const glyphSet = glyphSets.find((g) => g.slug === draft.visual.glyphSetSlug)?.config ?? glyphSets[0]?.config;
        if (pal && singleTemplate && wrap && ribbon && seal && glyphSet) {
          const previewScene: GiftSceneInput = {
            title: labPreview.species.displayName,
            sceneTemplate: { ...singleTemplate, stages: ['bloomed'] },
            flowers: [{ species: labPreview.species, palette: pal, quantity: 1, scale: 1.15 }],
            arrangement: 'single-stem',
            wrap,
            ribbon,
            letter: { ...draft.letter, openingLine: labPreview.species.displayName, closingLine: '' },
            seal,
            visual: { ...draft.visual, showLiveCode: false },
            visualPalette: pal,
            glyphSet,
            music: null,
          };
          return previewScene;
        }
      }
      return resolveGiftSceneInput(draft, catalog);
    } catch {
      return null;
    }
  }, [draft, catalog, activeTab, labPreview, palettes, sceneTemplates, wraps, ribbons, seals, glyphSets]);

  const handleSnapshot = useCallback((next: TimelineSnapshot) => {
    setSnapshot(next);
  }, []);

  const handleApplyPreset = (preset: PresetDef): void => {
    if (draft === null || catalog === null) return;
    const validItems = preset.items.filter((item) =>
      catalog.flowers.some((f) => f.slug === item.flowerSlug),
    );
    if (validItems.length === 0) return;
    setDraft({
      ...draft,
      sceneTemplateSlug:
        preset.sceneTemplateSlug !== undefined &&
        sceneTemplates.some((tpl) => tpl.slug === preset.sceneTemplateSlug)
          ? preset.sceneTemplateSlug
          : draft.sceneTemplateSlug,
      bouquet: {
        ...draft.bouquet,
        items: validItems.map((it) => ({ ...it, scale: 1 })),
        arrangement: preset.arrangement,
        wrapSlug: wraps.some((w) => w.slug === preset.wrapSlug) ? preset.wrapSlug : draft.bouquet.wrapSlug,
        ribbonSlug: ribbons.some((r) => r.slug === preset.ribbonSlug) ? preset.ribbonSlug : draft.bouquet.ribbonSlug,
      },
      visual: {
        ...draft.visual,
        paletteSlug: palettes.some((p) => p.slug === preset.paletteSlug) ? preset.paletteSlug : draft.visual.paletteSlug,
        animations: undefined,
      },
    });
    showToast(`Preset aplicado: ${preset.label}`);
  };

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
      setGifts((prev) => [saved, ...prev.filter((item) => item.id !== saved.id)]);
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

  const handleAttachManualSpotify = async (): Promise<void> => {
    if (draft === null) return;
    const trackId = extractSpotifyTrackId(manualTrackUrl);
    if (trackId === null) {
      setError('Cole um link válido do Spotify (ex.: https://open.spotify.com/track/...) ou ID de 22 caracteres.');
      return;
    }
    setError(null);
    setSpotifySearching(true);
    try {
      const resolved = await apiClient.getSpotifyTrack(trackId);
      setDraft({
        ...draft,
        music: {
          ...resolved,
          startAtSeconds: 0,
        },
      });
      setManualTrackUrl('');
      showToast(
        resolved.previewUrl
          ? `Faixa anexada com autoplay: ${resolved.title}`
          : `Faixa anexada: ${resolved.title}`,
      );
    } catch {
      setDraft({
        ...draft,
        music: {
          provider: 'spotify',
          trackId,
          title: 'Música do Spotify',
          artist: 'Link anexado',
          startAtSeconds: 0,
        },
      });
      setManualTrackUrl('');
      showToast('Faixa do Spotify anexada.');
    } finally {
      setSpotifySearching(false);
    }
  };

  const updateAnimations = (patch: Partial<GiftAnimationConfig>): void => {
    if (draft === null) return;
    const merged: GiftAnimationConfig = {
      ...(draft.visual.animations ?? {}),
      ...patch,
    };
    setDraft({
      ...draft,
      visual: {
        ...draft.visual,
        animations: merged,
      },
    });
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
      <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#050406] text-[#d4bec5]">
        <Flower2 className="mb-3 h-8 w-8 animate-pulse text-[#e8436d]" />
        <p className="font-mono text-xs tracking-widest uppercase">Abrindo a floricultura...</p>
      </div>
    );
  }

  const stageFrameClass =
    viewportMode === 'fill'
      ? 'h-full w-full'
      : viewportMode === '9:16'
        ? 'aspect-[9/16] h-full max-w-full'
        : viewportMode === '16:9'
          ? 'aspect-[16/9] w-full max-h-full max-w-5xl'
          : 'aspect-square h-full max-w-full';

  const shareUrl =
    activeShareToken !== null ? `${window.location.origin}/g/${activeShareToken}` : null;
  const whatsappUrl =
    shareUrl !== null
      ? `https://wa.me/?text=${encodeURIComponent(
          `Preparei um presente em código pra você${draft.recipientName ? `, ${draft.recipientName}` : ''} 🌹\n${shareUrl}`,
        )}`
      : null;

  const tabs: ReadonlyArray<{ id: StudioTab; label: string; icon: typeof Flower2 }> = [
    { id: 'bouquet', label: 'Buquê', icon: Flower2 },
    { id: 'letter', label: 'Carta', icon: Mail },
    { id: 'visual', label: 'Visual', icon: Sparkles },
    { id: 'music', label: 'Música', icon: Music },
    { id: 'catalog', label: 'Catálogo', icon: FlaskConical },
    { id: 'share', label: 'Entrega', icon: Send },
  ];

  const activeMusicStart = draft.music?.startAtSeconds ?? 0;
  const activeTemplateConfig =
    sceneTemplates.find((tpl) => tpl.slug === draft.sceneTemplateSlug)?.config ??
    sceneTemplates[0]?.config;
  const effectiveAnim =
    activeTemplateConfig !== undefined
      ? resolveEffectiveSceneConfig(activeTemplateConfig, draft.visual)
      : null;

  return (
    <div className="flex min-h-[100dvh] w-full flex-col overflow-x-hidden bg-[#050406] text-[#f5ecee]">
      {/* Header */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-[#2c2026] bg-[#0c080b]/95 px-3 py-2 backdrop-blur-md sm:px-5 sm:py-2.5">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          {user.avatarUrl ? (
            <img
              src={user.avatarUrl}
              alt={user.displayName}
              className="h-8 w-8 shrink-0 rounded-full border border-[#e8436d]/50 object-cover"
            />
          ) : (
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#e8436d]/40 bg-[#e8436d]/10 text-[#ff9bb3]">
              <Flower2 className="h-4 w-4" />
            </div>
          )}
          <div className="min-w-0">
            <h1
              className="truncate text-lg leading-none font-semibold sm:text-xl"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Digital Flowers
            </h1>
            <p className="mt-0.5 hidden truncate font-mono text-[10px] tracking-widest text-[#9f868f] uppercase sm:block">
              Ateliê · {user.displayName}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => {
              setPanelCollapsed((prev) => !prev);
            }}
            title={panelCollapsed ? 'Mostrar painel' : 'Expandir palco'}
            className="flex items-center gap-1.5 rounded-xl border border-[#2c2026] bg-[#181116] px-2.5 py-1.5 text-xs text-[#d4bec5] transition hover:border-[#e8436d]"
          >
            {panelCollapsed ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{panelCollapsed ? 'Painel' : 'Palco amplo'}</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              void handleSave();
            }}
            title="Salvar"
            className="flex items-center gap-1.5 rounded-xl border border-[#2c2026] bg-[#181116] px-2.5 py-1.5 text-xs font-medium text-[#f5ecee] transition hover:border-[#e8436d] disabled:opacity-60 sm:px-3"
          >
            <Save className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Salvar</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              void handlePublish();
            }}
            className="flex items-center gap-1.5 rounded-xl bg-[#e8436d] px-2.5 py-1.5 text-xs font-medium text-white transition hover:bg-[#f0567d] disabled:opacity-60 sm:px-3.5"
          >
            <Send className="h-3.5 w-3.5" />
            <span>Publicar</span>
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
        <div className="fixed top-14 right-3 left-3 z-40 space-y-2 sm:top-16 sm:right-4 sm:left-auto sm:max-w-sm">
          {error !== null && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-[#e8436d]/50 bg-[#1a0b12]/95 px-4 py-2.5 text-xs text-[#ffb3c6] shadow-xl backdrop-blur-md">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                }}
                className="shrink-0 underline"
              >
                fechar
              </button>
            </div>
          )}
          {toast !== null && (
            <div className="rounded-xl border border-emerald-500/40 bg-[#0c1a14]/95 px-4 py-2.5 text-xs text-emerald-200 shadow-xl backdrop-blur-md">
              {toast}
            </div>
          )}
        </div>
      )}

      {/* Main Responsive Split Workspace: stage on top on mobile, giant live stage on desktop */}
      <main
        className={`flex flex-1 flex-col-reverse lg:grid ${
          panelCollapsed ? 'lg:grid-cols-1' : 'lg:grid-cols-[410px_1fr]'
        }`}
      >
        {/* Control Panel */}
        {!panelCollapsed && (
          <aside className="flex w-full min-w-0 flex-col border-t border-[#2c2026] bg-[#0e090c] lg:h-[calc(100dvh-53px)] lg:border-t-0 lg:border-r">
            <nav className="grid grid-cols-6 border-b border-[#2c2026]">
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(tab.id);
                      if (tab.id !== 'catalog') {
                        setLabPreview(null);
                      }
                    }}
                    className={`flex min-w-0 flex-col items-center gap-1 px-0.5 py-2.5 text-[10px] font-medium transition ${
                      active
                        ? 'border-b-2 border-[#e8436d] bg-[#181116] text-[#ff9bb3]'
                        : 'text-[#9f868f] hover:text-[#f5ecee]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="max-w-full truncate">{tab.label}</span>
                  </button>
                );
              })}
            </nav>

            <div className="flex-1 space-y-5 overflow-y-auto p-4">
              {/* TAB: BOUQUET */}
              {activeTab === 'bouquet' && (
                <>
                  <section className="space-y-2">
                    <h2 className="font-mono text-[10px] tracking-widest text-[#b89fa7] uppercase">
                      Inspirações rápidas (1 clique)
                    </h2>
                    <div className="grid grid-cols-2 gap-1.5">
                      {BOUQUET_PRESETS.map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => {
                            handleApplyPreset(preset);
                          }}
                          className="rounded-xl border border-[#2c2026] bg-[#170f14] px-2.5 py-2 text-left text-[11px] font-medium text-[#f5ecee] transition hover:border-[#e8436d]"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </section>

                  <section className="space-y-2.5">
                    <h2 className="font-mono text-[10px] tracking-widest text-[#b89fa7] uppercase">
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
                                max={15}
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
                          <label className="mt-2 block text-[11px] text-[#b89fa7]">
                            Tamanho da flor: {(item.scale ?? 1).toFixed(2)}×
                            <input
                              type="range"
                              min={0.5}
                              max={1.6}
                              step={0.05}
                              value={item.scale ?? 1}
                              onChange={(e) => {
                                const sc = Number(e.target.value);
                                const nextItems = draft.bouquet.items.map((it, idx) =>
                                  idx === index ? { ...it, scale: sc } : it,
                                );
                                setDraft({
                                  ...draft,
                                  bouquet: { ...draft.bouquet, items: nextItems },
                                });
                              }}
                              className="mt-1 w-full accent-[#e8436d]"
                            />
                          </label>
                        </div>
                      );
                    })}
                  </section>

                  <section className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h2 className="font-mono text-[10px] tracking-widest text-[#b89fa7] uppercase">
                        Adicionar Flor ({catalog.flowers.length})
                      </h2>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('catalog');
                        }}
                        className="text-[11px] text-[#ff9bb3] hover:underline"
                      >
                        + criar flor
                      </button>
                    </div>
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

                  <section className="space-y-3">
                    <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#2c2026] bg-[#140e12] px-3 py-2 text-xs text-[#e2cfd5]">
                      <span>Embrulho e laço no buquê</span>
                      <input
                        type="checkbox"
                        checked={
                          (effectiveAnim?.wrapEnabled ?? true) &&
                          draft.bouquet.arrangement !== 'single-stem'
                        }
                        onChange={(e) => {
                          const enabled = e.target.checked;
                          setDraft({
                            ...draft,
                            bouquet: {
                              ...draft.bouquet,
                              arrangement:
                                enabled && draft.bouquet.arrangement === 'single-stem'
                                  ? 'dome'
                                  : draft.bouquet.arrangement,
                            },
                            visual: {
                              ...draft.visual,
                              animations: {
                                ...(draft.visual.animations ?? {}),
                                wrapEnabled: enabled,
                              },
                            },
                          });
                        }}
                        className="accent-[#e8436d]"
                      />
                    </label>

                    <div className="grid grid-cols-2 gap-3">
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
                              bouquet: {
                                ...draft.bouquet,
                                wrapSlug: e.target.value,
                                arrangement:
                                  draft.bouquet.arrangement === 'single-stem'
                                    ? 'dome'
                                    : draft.bouquet.arrangement,
                              },
                              visual: {
                                ...draft.visual,
                                animations: {
                                  ...(draft.visual.animations ?? {}),
                                  wrapEnabled: true,
                                },
                              },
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
                              bouquet: {
                                ...draft.bouquet,
                                ribbonSlug: e.target.value,
                                arrangement:
                                  draft.bouquet.arrangement === 'single-stem'
                                    ? 'dome'
                                    : draft.bouquet.arrangement,
                              },
                              visual: {
                                ...draft.visual,
                                animations: {
                                  ...(draft.visual.animations ?? {}),
                                  wrapEnabled: true,
                                },
                              },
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
                    </div>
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
                      <span className="font-mono text-[10px] tracking-widest text-[#b89fa7] uppercase">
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

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                        className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-base text-[#f5ecee] sm:text-xs"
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
                        className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-base text-[#f5ecee] sm:text-xs"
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

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                        className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-base text-[#f5ecee] sm:text-xs"
                      >
                        <option value="ascii-3d">ASCII 3D</option>
                        <option value="particles">Partículas</option>
                        <option value="hybrid">Híbrido (ASCII + Glow)</option>
                      </select>
                    </label>

                    <label className="text-xs text-[#d4bec5]">
                      Formato Exportação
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
                        className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-base text-[#f5ecee] sm:text-xs"
                      >
                        <option value="9:16">9:16 (Reels / Celular)</option>
                        <option value="1:1">1:1 (Quadrado)</option>
                        <option value="16:9">16:9 (Desktop)</option>
                      </select>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                        className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-base text-[#f5ecee] sm:text-xs"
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
                        className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-base text-[#f5ecee] sm:text-xs"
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
                    Caracteres personalizados (desenha pétalas com o nome dela!)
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

                  {/* Composable Animations & Atmosphere Mixer */}
                  {effectiveAnim !== null && (
                    <div className="space-y-3 rounded-xl border border-[#e8436d]/30 bg-[#150d13] p-3">
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-[10px] tracking-widest text-[#ff9bb3] uppercase">
                          Combinar Animações & Atmosfera
                        </span>
                        {draft.visual.animations !== undefined && (
                          <button
                            type="button"
                            onClick={() => {
                              setDraft({
                                ...draft,
                                visual: { ...draft.visual, animations: undefined },
                              });
                            }}
                            className="text-[10px] text-[#b89fa7] hover:text-[#ff9bb3] hover:underline"
                          >
                            resetar cena
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <label className="text-[11px] text-[#d4bec5]">
                          Abertura / Intro
                          <select
                            value={effectiveAnim.introStyle}
                            onChange={(e) => {
                              updateAnimations({ introStyle: e.target.value as GiftIntroStyle });
                            }}
                            className="mt-1 w-full rounded-lg border border-[#2c2026] bg-[#0a0709] px-2.5 py-1.5 text-xs text-[#f5ecee]"
                          >
                            <option value="envelope-letter">Envelope + Carta</option>
                            <option value="vortex-materialize">Vórtice de Pétalas</option>
                            <option value="stem-growth">Caules Crescendo</option>
                            <option value="none">Direto no Buquê</option>
                          </select>
                        </label>

                        <label className="text-[11px] text-[#d4bec5]">
                          Estilo de Desabrochar
                          <select
                            value={effectiveAnim.bloomStyle}
                            onChange={(e) => {
                              updateAnimations({ bloomStyle: e.target.value as GiftBloomStyle });
                            }}
                            className="mt-1 w-full rounded-lg border border-[#2c2026] bg-[#0a0709] px-2.5 py-1.5 text-xs text-[#f5ecee]"
                          >
                            <option value="sequential">Sequencial (Centro → Borda)</option>
                            <option value="spiral-wave">Onda Espiral</option>
                            <option value="simultaneous">Simultâneo</option>
                          </select>
                        </label>

                        <label className="text-[11px] text-[#d4bec5]">
                          Borboletas 3D
                          <select
                            value={effectiveAnim.butterflyMode}
                            onChange={(e) => {
                              updateAnimations({
                                butterflyMode: e.target.value as GiftButterflyMode,
                              });
                            }}
                            className="mt-1 w-full rounded-lg border border-[#2c2026] bg-[#0a0709] px-2.5 py-1.5 text-xs text-[#f5ecee]"
                          >
                            <option value="none">Sem borboletas</option>
                            <option value="morpho-solo">Borboleta Morpho Azul</option>
                            <option value="golden-swarm">Enxame Dourado</option>
                            <option value="palette-swarm">Enxame da Paleta</option>
                          </select>
                        </label>

                        <label className="text-[11px] text-[#d4bec5]">
                          Coreografia de Câmera
                          <select
                            value={effectiveAnim.cameraChoreography}
                            onChange={(e) => {
                              updateAnimations({
                                cameraChoreography: e.target.value as GiftCameraChoreography,
                              });
                            }}
                            className="mt-1 w-full rounded-lg border border-[#2c2026] bg-[#0a0709] px-2.5 py-1.5 text-xs text-[#f5ecee]"
                          >
                            <option value="gentle-sway">Balanço Suave</option>
                            <option value="macro-closeup">Close-up Macro</option>
                            <option value="turntable-360">Giro 360° Contínuo</option>
                            <option value="dramatic-rise">Subida Dramática</option>
                            <option value="static-orbit">Órbita Estática</option>
                          </select>
                        </label>
                      </div>

                      <div className="space-y-1.5">
                        <span className="font-mono text-[9px] tracking-widest text-[#9f868f] uppercase">
                          Camadas Combináveis (ative quantas quiser)
                        </span>
                        <div className="grid grid-cols-2 gap-1.5">
                          {(
                            [
                              { key: 'fallingPetals', label: 'Pétalas 3D Caindo', value: effectiveAnim.fallingPetals },
                              { key: 'fireflies', label: 'Vaga-lumes Dourados', value: effectiveAnim.fireflies },
                              { key: 'starfield', label: 'Céu Estrelado', value: effectiveAnim.starfield },
                              { key: 'heartConstellation', label: 'Constelação Coração', value: effectiveAnim.heartConstellation },
                              { key: 'breezeSwirl', label: 'Brisa Intensa', value: effectiveAnim.breezeSwirl },
                              { key: 'wrapEnabled', label: 'Embrulho & Laço', value: effectiveAnim.wrapEnabled },
                            ] as const
                          ).map((toggle) => (
                            <button
                              key={toggle.key}
                              type="button"
                              onClick={() => {
                                updateAnimations({ [toggle.key]: !toggle.value });
                              }}
                              className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] transition ${
                                toggle.value
                                  ? 'border-[#e8436d] bg-[#e8436d]/20 text-[#ffd1df]'
                                  : 'border-[#2c2026] bg-[#0b070a] text-[#9f868f] hover:border-[#e8436d]/40'
                              }`}
                            >
                              <span className="truncate">{toggle.label}</span>
                              <span className="ml-1 font-mono text-[9px]">
                                {toggle.value ? 'ON' : 'OFF'}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>

                      <label className="block text-[11px] text-[#c7b1b8]">
                        Velocidade da Animação: {effectiveAnim.animationSpeed.toFixed(1)}×
                        <input
                          type="range"
                          min={0.5}
                          max={2.0}
                          step={0.1}
                          value={effectiveAnim.animationSpeed}
                          onChange={(e) => {
                            updateAnimations({ animationSpeed: Number(e.target.value) });
                          }}
                          className="mt-1 w-full accent-[#e8436d]"
                        />
                      </label>
                    </div>
                  )}

                  {/* Stage Background & Optical Fine Tuning */}
                  <div className="space-y-3 rounded-xl border border-[#2c2026] bg-[#140d12] p-3">
                    <span className="font-mono text-[10px] tracking-widest text-[#b89fa7] uppercase">
                      Palco, Densidade ASCII & Luz
                    </span>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <label className="text-[11px] text-[#d4bec5]">
                        Cenário de Fundo
                        <select
                          value={draft.visual.backgroundPreset ?? 'obsidian-night'}
                          onChange={(e) => {
                            setDraft({
                              ...draft,
                              visual: {
                                ...draft.visual,
                                backgroundPreset: e.target.value as GiftBackgroundPreset,
                              },
                            });
                          }}
                          className="mt-1 w-full rounded-lg border border-[#2c2026] bg-[#0a0709] px-2.5 py-1.5 text-xs text-[#f5ecee]"
                        >
                          <option value="obsidian-night">Obsidiana Profunda</option>
                          <option value="velvet-midnight">Meia-Noite Azulada</option>
                          <option value="rose-noir">Rosa Noir</option>
                          <option value="starlit-indigo">Índigo Estrelar</option>
                          <option value="warm-espresso">Café Quente</option>
                          <option value="custom">Cor Personalizada</option>
                        </select>
                      </label>

                      <label className="text-[11px] text-[#d4bec5]">
                        Densidade ASCII
                        <select
                          value={draft.visual.asciiDensity ?? 'balanced'}
                          onChange={(e) => {
                            setDraft({
                              ...draft,
                              visual: {
                                ...draft.visual,
                                asciiDensity: e.target.value as GiftAsciiDensity,
                              },
                            });
                          }}
                          className="mt-1 w-full rounded-lg border border-[#2c2026] bg-[#0a0709] px-2.5 py-1.5 text-xs text-[#f5ecee]"
                        >
                          <option value="fine">Fina (Ultra Detalhada)</option>
                          <option value="balanced">Equilibrada</option>
                          <option value="bold">Marcante (Glifos Maiores)</option>
                        </select>
                      </label>
                    </div>

                    {draft.visual.backgroundPreset === 'custom' && (
                      <label className="flex items-center justify-between text-[11px] text-[#d4bec5]">
                        <span>Cor de fundo personalizada</span>
                        <input
                          type="color"
                          value={draft.visual.customBackgroundColor ?? '#0a0408'}
                          onChange={(e) => {
                            setDraft({
                              ...draft,
                              visual: {
                                ...draft.visual,
                                customBackgroundColor: e.target.value,
                              },
                            });
                          }}
                          className="h-7 w-16 cursor-pointer rounded border border-[#2c2026] bg-[#0a0709]"
                        />
                      </label>
                    )}

                    <div className="grid grid-cols-2 gap-2.5 text-[11px] text-[#c7b1b8]">
                      <label>
                        Brilho / Bloom: {(draft.visual.bloomStrength ?? 1.0).toFixed(1)}
                        <input
                          type="range"
                          min={0}
                          max={2}
                          step={0.1}
                          value={draft.visual.bloomStrength ?? 1.0}
                          onChange={(e) => {
                            setDraft({
                              ...draft,
                              visual: { ...draft.visual, bloomStrength: Number(e.target.value) },
                            });
                          }}
                          className="mt-1 w-full accent-[#e8436d]"
                        />
                      </label>
                      <label>
                        Exposição: {(draft.visual.ambientExposure ?? 1.06).toFixed(2)}
                        <input
                          type="range"
                          min={0.65}
                          max={1.6}
                          step={0.05}
                          value={draft.visual.ambientExposure ?? 1.06}
                          onChange={(e) => {
                            setDraft({
                              ...draft,
                              visual: { ...draft.visual, ambientExposure: Number(e.target.value) },
                            });
                          }}
                          className="mt-1 w-full accent-[#e8436d]"
                        />
                      </label>
                    </div>

                    <label className="block text-[11px] text-[#c7b1b8]">
                      Intensidade de partículas: {draft.visual.particleIntensity.toFixed(1)}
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
                  </div>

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
                    <div className="space-y-3 rounded-xl border border-[#e8436d]/30 bg-[#181016] p-3">
                      <div className="flex items-center justify-between">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-[#f5ecee]">
                            {draft.music.title}
                          </p>
                          <p className="truncate text-[11px] text-[#b89fa7]">
                            {draft.music.artist}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setDraft({ ...draft, music: null });
                          }}
                          className="shrink-0 text-xs text-[#ff9bb3] hover:underline"
                        >
                          remover
                        </button>
                      </div>

                      <MusicSnippetPicker
                        music={draft.music}
                        onChange={(nextMusic) => {
                          setDraft({ ...draft, music: nextMusic });
                        }}
                      />

                      {draft.music.previewUrl ? (
                        <div className="space-y-2">
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setShowSpotifyWidget((prev) => !prev);
                              }}
                              className="rounded-lg border border-[#2c2026] bg-[#120b10] px-2 py-1.5 text-[10px] text-[#b89fa7] transition hover:border-[#1db954]/50 hover:text-[#86efac]"
                            >
                              {showSpotifyWidget ? 'Ocultar widget Spotify' : 'Ver widget Spotify'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (draft.music === null || draft.music === undefined) return;
                                const { previewUrl: _removed, ...rest } = draft.music;
                                setDraft({
                                  ...draft,
                                  music: { ...rest, useOfficialEmbedOnly: true },
                                });
                                showToast('Usando player oficial do Spotify para esta faixa.');
                              }}
                              title="Usar apenas o player oficial do Spotify no presente"
                              className="rounded-lg border border-[#2c2026] bg-[#120b10] px-2 py-1.5 text-[10px] text-[#b89fa7] transition hover:border-[#e8436d]/60 hover:text-[#ffb3c6]"
                            >
                              Usar player Spotify
                            </button>
                          </div>
                          {showSpotifyWidget && (
                            <SpotifyEmbed
                              trackId={draft.music.trackId}
                              startAtSeconds={activeMusicStart}
                              compact={true}
                              directIframeOnly={true}
                            />
                          )}
                        </div>
                      ) : (
                        <SpotifyEmbed
                          trackId={draft.music.trackId}
                          startAtSeconds={activeMusicStart}
                          compact={true}
                          directIframeOnly={true}
                        />
                      )}
                    </div>
                  )}

                  <div className="space-y-2">
                    <h2 className="font-mono text-[10px] tracking-widest text-[#b89fa7] uppercase">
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
                            setDraft({
                              ...draft,
                              music: { ...track, startAtSeconds: 0 },
                            });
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
                          {track.previewUrl && (
                            <span className="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[9px] text-emerald-300">
                              autoplay
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2 border-t border-[#2c2026] pt-4">
                    <h2 className="font-mono text-[10px] tracking-widest text-[#b89fa7] uppercase">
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
                        disabled={spotifySearching}
                        onClick={() => {
                          void handleAttachManualSpotify();
                        }}
                        className="rounded-xl border border-[#2c2026] bg-[#181116] px-3 py-2 text-xs text-[#f5ecee] hover:border-[#e8436d] disabled:opacity-50"
                      >
                        Anexar
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB: CATALOG LAB */}
              {activeTab === 'catalog' && (
                <CatalogLabPanel
                  catalog={catalog}
                  onCatalogChange={setCatalog}
                  onPreviewFlower={(species, palSlug) => {
                    setLabPreview({ species, paletteSlug: palSlug });
                  }}
                  onToast={showToast}
                  onError={(msg) => {
                    setError(msg);
                  }}
                />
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
                          <div className="relative mt-1">
                            <input
                              type={showPasscode ? 'text' : 'password'}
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
                              className="w-full rounded-lg border border-[#2c2026] bg-[#0a0709] py-2 pr-10 pl-3 text-xs text-[#f5ecee]"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                setShowPasscode((prev) => !prev);
                              }}
                              className="absolute top-1/2 right-2 -translate-y-1/2 text-[#9f868f] hover:text-white"
                            >
                              {showPasscode ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                            </button>
                          </div>
                        </label>
                      </div>
                    )}
                  </div>

                  {shareUrl !== null && (
                    <div className="space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
                      <p className="flex items-center gap-1.5 text-xs font-medium text-emerald-200">
                        <Heart className="h-3.5 w-3.5 fill-current" /> Link pronto para enviar
                      </p>
                      <p className="truncate font-mono text-[11px] text-[#e8f5ee]">{shareUrl}</p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            void handleCopyShareLink();
                          }}
                          className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600/80 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
                        >
                          {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                          {copiedLink ? 'Copiado!' : 'Copiar'}
                        </button>
                        {whatsappUrl !== null && (
                          <a
                            href={whatsappUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="flex items-center gap-1 rounded-lg bg-[#25d366]/20 px-3 py-1.5 text-xs text-[#9df5be] hover:bg-[#25d366]/30"
                          >
                            <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                          </a>
                        )}
                        <a
                          href={shareUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center gap-1 rounded-lg border border-emerald-500/40 px-3 py-1.5 text-xs text-emerald-100 hover:bg-emerald-500/20"
                        >
                          <ExternalLink className="h-3.5 w-3.5" /> Abrir
                        </a>
                      </div>

                      <div className="flex flex-col items-center gap-2 border-t border-emerald-500/20 pt-3">
                        <QrCodeSvg value={shareUrl} size={148} />
                        <button
                          type="button"
                          onClick={() => {
                            downloadBlob(buildQrSvgBlob(shareUrl), 'digital-flowers-qr.svg');
                            showToast('QR Code SVG baixado!');
                          }}
                          className="flex items-center gap-1 text-[11px] text-emerald-200 hover:underline"
                        >
                          <Download className="h-3 w-3" /> Baixar QR Code (SVG)
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="space-y-2 border-t border-[#2c2026] pt-4">
                    <div className="flex items-center justify-between">
                      <h2 className="font-mono text-[10px] tracking-widest text-[#b89fa7] uppercase">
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
        )}

        {/* Right Live Preview Stage — definite height on mobile so canvas never collapses */}
        <section
          className={`flex w-full min-w-0 shrink-0 flex-col bg-[#070508] lg:h-[calc(100dvh-53px)] lg:max-h-none ${
            panelCollapsed
              ? 'h-[calc(100dvh-53px)]'
              : 'h-[58dvh] min-h-[360px] max-h-[580px]'
          }`}
        >
          {/* Top viewport pills */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-[#2c2026]/60 px-2.5 py-1.5 sm:px-4 sm:py-2">
            <div className="flex items-center gap-0.5 sm:gap-1">
              {(['fill', '9:16', '1:1', '16:9'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setViewportMode(mode);
                  }}
                  className={`rounded-lg px-2 py-1 font-mono text-[10px] transition sm:px-2.5 ${
                    viewportMode === mode
                      ? 'bg-[#e8436d] text-white'
                      : 'text-[#b89fa7] hover:bg-[#1a1116] hover:text-white'
                  }`}
                >
                  {mode === 'fill' ? 'Preencher' : mode}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <span className="hidden font-mono text-[10px] text-[#7f6770] xl:inline">
                Arraste 360° para girar · Scroll para zoom · Clique para pétalas
              </span>
              <button
                type="button"
                title="Testar a abertura exatamente como quem recebe o link verá"
                onClick={() => {
                  const nextSim = !simulateSeal;
                  setSimulateSeal(nextSim);
                  setSimOpened(false);
                  if (nextSim) {
                    rendererRef.current?.reset();
                  } else {
                    setPlaying(true);
                    rendererRef.current?.play();
                  }
                }}
                className={`rounded-lg border px-2 py-1 font-mono text-[10px] transition sm:px-2.5 ${
                  simulateSeal
                    ? 'border-[#e8436d] bg-[#e8436d]/15 text-[#ffb3c6]'
                    : 'border-[#2c2026] text-[#b89fa7] hover:border-[#e8436d]'
                }`}
              >
                {simulateSeal ? 'Sair da simulação' : 'Simular entrega'}
              </button>
            </div>
          </div>

          <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-1.5 sm:p-4">
            {sceneInput !== null && (
              <div
                className={`relative overflow-hidden rounded-2xl border border-[#2c2026] shadow-[0_0_80px_rgba(232,67,109,0.12)] ${stageFrameClass}`}
              >
                {(() => {
                  const simHasSeal = effectiveAnim?.stages.includes('sealed') ?? false;
                  const showSimCurtain = simulateSeal && !simHasSeal && !simOpened;
                  const showSimSealBtn =
                    simulateSeal &&
                    simHasSeal &&
                    !simOpened &&
                    (snapshot === null || snapshot.stage === 'sealed');

                  return (
                    <>
                      <SceneCanvas
                        sceneInput={sceneInput}
                        playing={playing && !showSimCurtain}
                        waitForSealInteraction={simulateSeal}
                        showCameraControls={!showSimCurtain}
                        rendererRef={rendererRef}
                        onSnapshot={handleSnapshot}
                        className="h-full w-full"
                      />
                      {showSimCurtain && (
                        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-[#050307]/95 px-6 text-center backdrop-blur-md">
                          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full border border-[#ff9bb3]/45 bg-[#e8436d]/15 text-[#ff9bb3] shadow-[0_0_32px_rgba(232,67,109,0.45)]">
                            <Heart className="h-6 w-6 animate-pulse fill-current" />
                          </div>
                          <p
                            className="text-2xl font-semibold text-[#f8eef1]"
                            style={{ fontFamily: 'var(--font-display)' }}
                          >
                            {draft.title}
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setSimOpened(true);
                              setPlaying(true);
                              rendererRef.current?.reset();
                              rendererRef.current?.triggerSealOpen();
                              rendererRef.current?.play();
                            }}
                            className="mt-6 flex items-center gap-2 rounded-full border border-[#ff9bb3]/60 bg-[#e8436d] px-6 py-2.5 text-xs font-medium text-white shadow-[0_0_28px_rgba(232,67,109,0.5)] transition hover:scale-105"
                          >
                            <Heart className="h-3.5 w-3.5 fill-current" />
                            <span>Toque para abrir seu presente</span>
                          </button>
                        </div>
                      )}
                      {showSimSealBtn && (
                        <button
                          type="button"
                          onClick={() => {
                            setSimOpened(true);
                            setPlaying(true);
                            rendererRef.current?.triggerSealOpen();
                            rendererRef.current?.play();
                          }}
                          className={`absolute left-1/2 z-10 -translate-x-1/2 rounded-full border border-[#ff9bb3]/60 bg-[#1a0d14]/90 px-5 py-2 text-xs font-medium text-[#fff0f4] shadow-[0_0_24px_rgba(232,67,109,0.45)] backdrop-blur-md transition hover:scale-105 hover:bg-[#e8436d] ${
                            sceneInput.visual.showLiveCode
                              ? 'bottom-[calc(min(180px,max(96px,21%))+0.75rem)]'
                              : 'bottom-10'
                          }`}
                        >
                          Toque para abrir o lacre
                        </button>
                      )}
                    </>
                  );
                })()}
              </div>
            )}
          </div>

          {/* Bottom Playback & Export Bar */}
          <div className="flex flex-wrap items-center gap-2 border-t border-[#2c2026]/80 bg-[#0d090c]/95 px-2.5 py-2 backdrop-blur-md sm:gap-3 sm:px-4 sm:py-2.5">
            <button
              type="button"
              onClick={() => {
                setPlaying((prev) => !prev);
              }}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#e8436d] text-white transition hover:bg-[#f0567d]"
              title={playing ? 'Pausar' : 'Reproduzir'}
            >
              {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => {
                setSimOpened(false);
                rendererRef.current?.reset();
              }}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#2c2026] text-[#d4bec5] hover:border-[#e8436d]"
              title="Reiniciar"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>

            <div className="flex min-w-[100px] flex-1 flex-col gap-0.5">
              <input
                type="range"
                aria-label="Linha do tempo da animação"
                data-testid="timeline-scrubber"
                min={0}
                max={snapshot?.totalDurationSeconds ?? 18}
                step={0.05}
                value={snapshot?.elapsedSeconds ?? 0}
                onChange={(e) => {
                  const targetSec = Number(e.target.value);
                  if (simulateSeal && targetSec > 0.2) {
                    setSimOpened(true);
                  }
                  rendererRef.current?.seek(targetSec);
                }}
                className="w-full accent-[#e8436d]"
              />
              <div className="flex items-center justify-between gap-2 font-mono text-[10px] whitespace-nowrap text-[#9f868f]">
                <span data-testid="timeline-stage" className="uppercase">
                  {snapshot?.stage ?? 'sealed'}
                </span>
                <span className="tabular-nums">
                  {snapshot?.glyphCount.toLocaleString('pt-BR') ?? 0}
                  <span className="hidden sm:inline"> glifos</span>
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={exportProgress !== null}
              onClick={() => {
                void handleSnapshotExport();
              }}
              className="flex shrink-0 items-center gap-1 rounded-xl border border-[#2c2026] bg-[#181116] px-2.5 py-1.5 text-xs text-[#f5ecee] hover:border-[#e8436d] disabled:opacity-50 sm:gap-1.5 sm:px-3"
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
              className="flex shrink-0 items-center gap-1 rounded-xl border border-[#e8436d]/50 bg-[#e8436d]/15 px-2.5 py-1.5 text-xs font-medium text-[#ffb3c6] hover:bg-[#e8436d]/25 disabled:opacity-50 sm:gap-1.5 sm:px-3"
            >
              <Film className="h-3.5 w-3.5" />
              {exportProgress !== null ? (
                `${Math.round(exportProgress * 100)}%`
              ) : (
                <>
                  <span className="hidden sm:inline">Exportar </span>Vídeo
                </>
              )}
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}
