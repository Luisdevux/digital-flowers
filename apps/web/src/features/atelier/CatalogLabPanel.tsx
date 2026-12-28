import type {
  CatalogAsset,
  FlowerBotanicalForm,
  FlowerCenterStyle,
  FlowerGeometrySpec,
  FlowerLeafShape,
  FlowerSpecies,
  PaletteConfig,
} from '@digital-flowers/domain';
import { Palette, Plus, Save, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { apiClient, ApiClientError, type DynamicCatalog } from '../../core/api-client';

export interface CatalogLabPanelProps {
  readonly catalog: DynamicCatalog;
  readonly onCatalogChange: (next: DynamicCatalog) => void;
  readonly onPreviewFlower: (species: FlowerSpecies, paletteSlug: string) => void;
  readonly onToast: (message: string) => void;
  readonly onError: (message: string) => void;
}

function toSlug(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

const DEFAULT_GEOMETRY: FlowerGeometrySpec = {
  botanicalForm: 'rosette',
  petalLayers: 6,
  petalsPerLayer: 7,
  radialHarmonic: 5,
  cupCurvature: 1.15,
  spiralTwist: 0.55,
  bloomSpread: 1.05,
  centerStyle: 'spiral',
  centerRadiusRatio: 0.16,
  stemCurvature: 0.12,
  stemHeight: 1.55,
  leafPairs: 2,
  leafShape: 'serrated',
  hasThorns: false,
  headCount: 1,
};

const DEFAULT_PALETTE_CONFIG: PaletteConfig = {
  shadow: '#301028',
  core: '#7a1f5c',
  mid: '#c9438f',
  outer: '#f087be',
  highlight: '#ffd8eb',
  stem: '#1f5e42',
  leaf: '#358860',
  aura: '#b8327c',
  text: '#fcf0f6',
};

export function CatalogLabPanel({
  catalog,
  onCatalogChange,
  onPreviewFlower,
  onToast,
  onError,
}: CatalogLabPanelProps) {
  const palettes = catalog.assets.filter(
    (asset): asset is Extract<CatalogAsset, { kind: 'palette' }> => asset.kind === 'palette',
  );
  const defaultPaletteSlug = palettes[0]?.slug ?? 'velvet-crimson';

  const [mode, setMode] = useState<'flower' | 'palette'>('flower');
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Flower form state
  const [displayName, setDisplayName] = useState('');
  const [slug, setSlug] = useState('');
  const [botanicalName, setBotanicalName] = useState('');
  const [meaning, setMeaning] = useState('');
  const [paletteSlug, setPaletteSlug] = useState(defaultPaletteSlug);
  const [geometry, setGeometry] = useState<FlowerGeometrySpec>(DEFAULT_GEOMETRY);

  // Palette form state
  const [palName, setPalName] = useState('');
  const [palSlug, setPalSlug] = useState('');
  const [palConfig, setPalConfig] = useState<PaletteConfig>(DEFAULT_PALETTE_CONFIG);

  const emitLivePreview = (nextGeometry: FlowerGeometrySpec, nextPalSlug = paletteSlug): void => {
    const species: FlowerSpecies = {
      slug: slug || 'preview-flower',
      displayName: displayName || 'Nova Flor',
      botanicalName: botanicalName || 'Flora digitalis',
      meaning: meaning || 'Criada no laboratório do ateliê.',
      geometrySpec: nextGeometry,
      defaultPaletteSlugs: [nextPalSlug],
      tags: ['custom'],
      active: true,
      schemaVersion: 1,
    };
    onPreviewFlower(species, nextPalSlug);
  };

  const updateGeom = <K extends keyof FlowerGeometrySpec>(
    key: K,
    value: FlowerGeometrySpec[K],
  ): void => {
    const next = { ...geometry, [key]: value };
    setGeometry(next);
    emitLivePreview(next);
  };

  const handleLoadFlowerForEdit = (flower: FlowerSpecies): void => {
    setEditingSlug(flower.slug);
    setDisplayName(flower.displayName);
    setSlug(flower.slug);
    setBotanicalName(flower.botanicalName);
    setMeaning(flower.meaning);
    const chosenPal = flower.defaultPaletteSlugs[0] ?? defaultPaletteSlug;
    setPaletteSlug(chosenPal);
    setGeometry(flower.geometrySpec);
    onPreviewFlower(flower, chosenPal);
  };

  const handleResetFlowerForm = (): void => {
    setEditingSlug(null);
    setDisplayName('');
    setSlug('');
    setBotanicalName('');
    setMeaning('');
    setGeometry(DEFAULT_GEOMETRY);
  };

  const handleSaveFlower = async (): Promise<void> => {
    const finalSlug = editingSlug ?? (slug.trim() || toSlug(displayName));
    if (displayName.trim().length < 2 || finalSlug.length < 2) {
      onError('Informe um nome válido para a flor (mínimo 2 caracteres).');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        displayName: displayName.trim(),
        botanicalName: botanicalName.trim() || 'Flora digitalis',
        meaning: meaning.trim() || 'Beleza única cultivada em código.',
        geometrySpec: geometry,
        defaultPaletteSlugs: [paletteSlug],
        tags: ['custom', 'bouquet'],
        active: true,
      };
      const saved =
        editingSlug !== null
          ? await apiClient.updateFlower(editingSlug, payload)
          : await apiClient.createFlower({ slug: finalSlug, ...payload });

      const nextFlowers =
        editingSlug !== null
          ? catalog.flowers.map((f) => (f.slug === saved.slug ? saved : f))
          : [...catalog.flowers, saved].sort((a, b) => a.displayName.localeCompare(b.displayName));
      onCatalogChange({ ...catalog, flowers: nextFlowers });
      setEditingSlug(saved.slug);
      setSlug(saved.slug);
      onToast(
        editingSlug !== null
          ? `Flor "${saved.displayName}" atualizada!`
          : `Flor "${saved.displayName}" cadastrada no catálogo!`,
      );
    } catch (err) {
      onError(err instanceof ApiClientError ? err.message : 'Erro ao salvar espécie de flor.');
    } finally {
      setSaving(false);
    }
  };

  const handleSavePalette = async (): Promise<void> => {
    const finalSlug = palSlug.trim() || toSlug(palName);
    if (palName.trim().length < 2 || finalSlug.length < 2) {
      onError('Informe um nome válido para a paleta.');
      return;
    }
    setSaving(true);
    try {
      const created = await apiClient.createAsset({
        kind: 'palette',
        slug: finalSlug,
        displayName: palName.trim(),
        description: 'Paleta criada no ateliê.',
        active: true,
        config: palConfig,
      });
      onCatalogChange({ ...catalog, assets: [...catalog.assets, created] });
      setPaletteSlug(created.slug);
      setPalName('');
      setPalSlug('');
      onToast(`Paleta "${created.displayName}" adicionada ao catálogo!`);
    } catch (err) {
      onError(err instanceof ApiClientError ? err.message : 'Erro ao salvar paleta.');
    } finally {
      setSaving(false);
    }
  };

  const paletteFields: ReadonlyArray<{ key: keyof PaletteConfig; label: string }> = [
    { key: 'shadow', label: 'Sombra' },
    { key: 'core', label: 'Miolo' },
    { key: 'mid', label: 'Pétala' },
    { key: 'outer', label: 'Borda' },
    { key: 'highlight', label: 'Brilho' },
    { key: 'stem', label: 'Caule' },
    { key: 'leaf', label: 'Folha' },
    { key: 'aura', label: 'Aura' },
    { key: 'text', label: 'Texto' },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[#2c2026] bg-[#0a0709] p-1">
        <button
          type="button"
          onClick={() => {
            setMode('flower');
          }}
          className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition ${
            mode === 'flower' ? 'bg-[#e8436d] text-white' : 'text-[#b89fa7] hover:text-white'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" /> Flores
        </button>
        <button
          type="button"
          onClick={() => {
            setMode('palette');
          }}
          className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition ${
            mode === 'palette' ? 'bg-[#e8436d] text-white' : 'text-[#b89fa7] hover:text-white'
          }`}
        >
          <Palette className="h-3.5 w-3.5" /> Paletas
        </button>
      </div>

      {mode === 'flower' ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-mono text-[11px] tracking-widest text-[#b89fa7] uppercase">
              {editingSlug ? `Editando: ${editingSlug}` : 'Nova Flor Paramétrica'}
            </h2>
            {editingSlug !== null && (
              <button
                type="button"
                onClick={handleResetFlowerForm}
                className="flex items-center gap-1 text-[11px] text-[#ff9bb3] hover:underline"
              >
                <Plus className="h-3 w-3" /> nova
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <label className="text-xs text-[#d4bec5]">
              Nome
              <input
                type="text"
                value={displayName}
                onChange={(e) => {
                  const val = e.target.value;
                  setDisplayName(val);
                  if (editingSlug === null) setSlug(toSlug(val));
                }}
                placeholder="Ex.: Camélia Rosa"
                className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-base text-[#f5ecee] sm:text-xs"
              />
            </label>
            <label className="text-xs text-[#d4bec5]">
              Slug
              <input
                type="text"
                disabled={editingSlug !== null}
                value={slug}
                onChange={(e) => {
                  setSlug(toSlug(e.target.value));
                }}
                placeholder="camelia-rosa"
                className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 font-mono text-base text-[#f5ecee] disabled:opacity-50 sm:text-xs"
              />
            </label>
            <label className="text-xs text-[#d4bec5]">
              Nome botânico
              <input
                type="text"
                value={botanicalName}
                onChange={(e) => {
                  setBotanicalName(e.target.value);
                }}
                placeholder="Camellia japonica"
                className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-base italic text-[#f5ecee] sm:text-xs"
              />
            </label>
            <label className="text-xs text-[#d4bec5]">
              Paleta padrão
              <select
                value={paletteSlug}
                onChange={(e) => {
                  setPaletteSlug(e.target.value);
                  emitLivePreview(geometry, e.target.value);
                }}
                className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-2.5 py-2 text-base text-[#f5ecee] sm:text-xs"
              >
                {palettes.map((pal) => (
                  <option key={pal.slug} value={pal.slug}>
                    {pal.displayName}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block text-xs text-[#d4bec5]">
            Significado romântico
            <input
              type="text"
              value={meaning}
              onChange={(e) => {
                setMeaning(e.target.value);
              }}
              placeholder="Ex.: Admiração e doçura eterna."
              className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-xs text-[#f5ecee]"
            />
          </label>

          <div className="space-y-3 rounded-xl border border-[#2c2026] bg-[#140e12] p-3">
            <p className="font-mono text-[10px] tracking-widest text-[#ff9bb3] uppercase">
              Geometria 3D ao vivo (arraste para testar)
            </p>
            <label className="block text-[11px] text-[#c7b1b8]">
              Família Botânica 3D
              <select
                value={geometry.botanicalForm ?? 'rosette'}
                onChange={(e) => {
                  updateGeom('botanicalForm', e.target.value as FlowerBotanicalForm);
                }}
                className="mt-1 w-full rounded-lg border border-[#2c2026] bg-[#0a0709] px-2.5 py-1.5 text-xs text-[#f5ecee]"
              >
                <option value="rosette">Roseta Espiral (Rosa / Peônia / Dália / Cravo)</option>
                <option value="lily">Lírio 6 Pétalas com Pintas (Stargazer)</option>
                <option value="goblet">Taça Fechada (Tulipa)</option>
                <option value="daisy">Disco & Raios (Girassol / Margarida)</option>
                <option value="orchid">Orquídea Phalaenopsis</option>
                <option value="blossom-branch">Ramo com Flores 5 Pétalas (Sakura)</option>
                <option value="spike">Espiga Aromática (Lavanda)</option>
                <option value="calla">Trombeta Escultural (Copo-de-Leite)</option>
                <option value="spider-lily">Umbela com Estames Longos (Lírio-Aranha)</option>
                <option value="spider-lily-open">Coroa Aberta c/ Estames Longos (Lírio-Aranha Aberto)</option>
                <option value="babys-breath">Nuvem de Mini Estrelas (Mosquitinho)</option>
                <option value="hydrangea">Globo de Floretes (Hortênsia)</option>
                <option value="lotus">Pétalas em Camadas (Flor de Lótus)</option>
              </select>
            </label>
            <div className="grid grid-cols-2 gap-3 text-[11px] text-[#c7b1b8]">
              <label>
                Camadas: {geometry.petalLayers}
                <input
                  type="range"
                  min={1}
                  max={12}
                  value={geometry.petalLayers}
                  onChange={(e) => {
                    updateGeom('petalLayers', Number(e.target.value));
                  }}
                  className="mt-1 w-full accent-[#e8436d]"
                />
              </label>
              <label>
                Pétalas/camada: {geometry.petalsPerLayer}
                <input
                  type="range"
                  min={1}
                  max={28}
                  value={geometry.petalsPerLayer}
                  onChange={(e) => {
                    updateGeom('petalsPerLayer', Number(e.target.value));
                  }}
                  className="mt-1 w-full accent-[#e8436d]"
                />
              </label>
              <label>
                Curvatura taça: {geometry.cupCurvature.toFixed(2)}
                <input
                  type="range"
                  min={0.1}
                  max={1.9}
                  step={0.05}
                  value={geometry.cupCurvature}
                  onChange={(e) => {
                    updateGeom('cupCurvature', Number(e.target.value));
                  }}
                  className="mt-1 w-full accent-[#e8436d]"
                />
              </label>
              <label>
                Abertura: {geometry.bloomSpread.toFixed(2)}
                <input
                  type="range"
                  min={0.4}
                  max={1.6}
                  step={0.05}
                  value={geometry.bloomSpread}
                  onChange={(e) => {
                    updateGeom('bloomSpread', Number(e.target.value));
                  }}
                  className="mt-1 w-full accent-[#e8436d]"
                />
              </label>
              <label>
                Torção espiral: {geometry.spiralTwist.toFixed(2)}
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={geometry.spiralTwist}
                  onChange={(e) => {
                    updateGeom('spiralTwist', Number(e.target.value));
                  }}
                  className="mt-1 w-full accent-[#e8436d]"
                />
              </label>
              <label>
                Nº cabeças: {geometry.headCount}
                <input
                  type="range"
                  min={1}
                  max={12}
                  value={geometry.headCount}
                  onChange={(e) => {
                    updateGeom('headCount', Number(e.target.value));
                  }}
                  className="mt-1 w-full accent-[#e8436d]"
                />
              </label>
              <label>
                Miolo
                <select
                  value={geometry.centerStyle}
                  onChange={(e) => {
                    updateGeom('centerStyle', e.target.value as FlowerCenterStyle);
                  }}
                  className="mt-1 w-full rounded-lg border border-[#2c2026] bg-[#0a0709] px-2 py-1 text-xs text-[#f5ecee]"
                >
                  <option value="spiral">Espiral (Rosa)</option>
                  <option value="button">Disco (Girassol)</option>
                  <option value="stamens">Estames (Lírio/Sakura)</option>
                  <option value="trumpets">Trombeta (Copo-de-leite)</option>
                  <option value="none">Sem miolo</option>
                </select>
              </label>
              <label>
                Folha
                <select
                  value={geometry.leafShape}
                  onChange={(e) => {
                    updateGeom('leafShape', e.target.value as FlowerLeafShape);
                  }}
                  className="mt-1 w-full rounded-lg border border-[#2c2026] bg-[#0a0709] px-2 py-1 text-xs text-[#f5ecee]"
                >
                  <option value="serrated">Serrilhada</option>
                  <option value="oval">Oval</option>
                  <option value="lanceolate">Lanceolada</option>
                  <option value="heart">Coração</option>
                  <option value="needle">Agulha</option>
                </select>
              </label>
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs text-[#d4bec5]">
              <input
                type="checkbox"
                checked={geometry.hasThorns}
                onChange={(e) => {
                  updateGeom('hasThorns', e.target.checked);
                }}
                className="accent-[#e8436d]"
              />
              Incluir espinhos no caule
            </label>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() => {
              void handleSaveFlower();
            }}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#e8436d] px-4 py-2.5 text-xs font-medium text-white transition hover:bg-[#f0567d] disabled:opacity-60"
          >
            <Save className="h-3.5 w-3.5" />
            {editingSlug ? 'Salvar alterações na espécie' : 'Cadastrar nova flor no catálogo'}
          </button>

          <div className="space-y-2 border-t border-[#2c2026] pt-3">
            <h3 className="font-mono text-[10px] tracking-widest text-[#b89fa7] uppercase">
              Editar espécie existente ({catalog.flowers.length})
            </h3>
            <div className="grid grid-cols-2 gap-1.5">
              {catalog.flowers.map((f) => (
                <button
                  key={f.slug}
                  type="button"
                  onClick={() => {
                    handleLoadFlowerForEdit(f);
                  }}
                  className={`truncate rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition ${
                    editingSlug === f.slug
                      ? 'border-[#e8436d] bg-[#1f1218] text-[#ff9bb3]'
                      : 'border-[#2c2026] bg-[#120c10] text-[#d4bec5] hover:border-[#e8436d]/50'
                  }`}
                >
                  {f.displayName}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <h2 className="font-mono text-[11px] tracking-widest text-[#b89fa7] uppercase">
            Nova Paleta de Cores
          </h2>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <label className="text-xs text-[#d4bec5]">
              Nome
              <input
                type="text"
                value={palName}
                onChange={(e) => {
                  const val = e.target.value;
                  setPalName(val);
                  setPalSlug(toSlug(val));
                }}
                placeholder="Ex.: Aurora Boreal"
                className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 text-base text-[#f5ecee] sm:text-xs"
              />
            </label>
            <label className="text-xs text-[#d4bec5]">
              Slug
              <input
                type="text"
                value={palSlug}
                onChange={(e) => {
                  setPalSlug(toSlug(e.target.value));
                }}
                placeholder="aurora-boreal"
                className="mt-1 w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-3 py-2 font-mono text-base text-[#f5ecee] sm:text-xs"
              />
            </label>
          </div>

          <div
            className="h-8 rounded-xl border border-[#2c2026]"
            style={{
              background: `linear-gradient(90deg, ${palConfig.shadow}, ${palConfig.core}, ${palConfig.mid}, ${palConfig.outer}, ${palConfig.highlight})`,
            }}
          />

          <div className="grid grid-cols-3 gap-2">
            {paletteFields.map((field) => (
              <label key={field.key} className="text-[11px] text-[#c7b1b8]">
                {field.label}
                <input
                  type="color"
                  value={palConfig[field.key]}
                  onChange={(e) => {
                    setPalConfig({ ...palConfig, [field.key]: e.target.value });
                  }}
                  className="mt-1 h-8 w-full cursor-pointer rounded-lg border border-[#2c2026] bg-[#0a0709] p-0.5"
                />
              </label>
            ))}
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() => {
              void handleSavePalette();
            }}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#e8436d] px-4 py-2.5 text-xs font-medium text-white transition hover:bg-[#f0567d] disabled:opacity-60"
          >
            <Save className="h-3.5 w-3.5" />
            Salvar paleta no catálogo
          </button>

          <div className="space-y-2 border-t border-[#2c2026] pt-3">
            <h3 className="font-mono text-[10px] tracking-widest text-[#b89fa7] uppercase">
              Paletas cadastradas ({palettes.length})
            </h3>
            <div className="space-y-1.5">
              {palettes.map((pal) => (
                <div
                  key={pal.slug}
                  className="flex items-center justify-between rounded-lg border border-[#2c2026] bg-[#120c10] px-2.5 py-1.5"
                >
                  <span className="text-xs text-[#f5ecee]">{pal.displayName}</span>
                  <div className="flex gap-1">
                    {[pal.config.shadow, pal.config.core, pal.config.mid, pal.config.outer, pal.config.highlight].map((hex) => (
                      <span
                        key={hex}
                        className="h-3.5 w-3.5 rounded-full border border-white/10"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
