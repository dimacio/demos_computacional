import React, { useMemo, useState } from 'react';
import {
  HELP_MANUAL_FILENAME,
  HELP_TOPICS,
  HelpBlock,
  HelpTopic,
  buildStandaloneHelpHtml,
  getHelpChapters,
} from '../data/helpManual';
import { HELP_SCREENSHOTS } from '../data/helpScreenshots';
import {
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Search,
} from 'lucide-react';

interface ChmHelpViewerProps {
  onDownloadHtml?: () => void;
}

function topicMatchesQuery(topic: HelpTopic, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  if (topic.title.toLowerCase().includes(needle)) return true;
  if (topic.summary.toLowerCase().includes(needle)) return true;
  if (topic.chapterTitle.toLowerCase().includes(needle)) return true;
  if (topic.keywords.some((k) => k.toLowerCase().includes(needle))) return true;
  for (const b of topic.blocks) {
    if (b.text && b.text.toLowerCase().includes(needle)) return true;
    if (b.caption && b.caption.toLowerCase().includes(needle)) return true;
    if (b.items && b.items.some((it) => it.toLowerCase().includes(needle))) return true;
    if (b.rows && b.rows.some((r) => r.some((c) => c.toLowerCase().includes(needle)))) return true;
  }
  return false;
}

function RenderBlock({ block }: { block: HelpBlock }) {
  if (block.type === 'screenshot' && block.screenshotId) {
    const svg = HELP_SCREENSHOTS[block.screenshotId];
    if (!svg) return null;
    const dataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    return (
      <figure className="border border-[#e2dfd5] bg-[#f3f1e8]">
        <img
          src={dataUri}
          alt={block.caption || 'Captura de pantalla del entorno'}
          className="block w-full h-auto"
        />
        {block.caption && (
          <figcaption className="px-3 py-1.5 text-[11px] text-[#6a665e] bg-[#ffffff] border-t border-[#e2dfd5]">
            {block.caption}
          </figcaption>
        )}
      </figure>
    );
  }
  if (block.type === 'p' && block.text) {
    return <p className="text-xs text-[#15130f] leading-relaxed">{block.text}</p>;
  }
  if (block.type === 'note' && block.text) {
    return (
      <div className="bg-[#f3f1e8] border border-[#e2dfd5] border-l-[3px] border-l-[#63b4db] px-3 py-2 text-xs text-[#15130f]">
        <strong className="font-semibold">Nota: </strong>
        {block.text}
      </div>
    );
  }
  if (block.type === 'warn' && block.text) {
    return (
      <div className="bg-[#f3f1e8] border border-[#e2dfd5] border-l-[3px] border-l-[#a0523a] px-3 py-2 text-xs text-[#15130f]">
        <strong className="font-semibold text-[#a0523a]">Atención: </strong>
        {block.text}
      </div>
    );
  }
  if (block.type === 'steps' && block.items) {
    return (
      <ol className="list-decimal pl-5 space-y-1.5 text-xs text-[#15130f] leading-relaxed">
        {block.items.map((item, idx) => (
          <li key={idx}>{item}</li>
        ))}
      </ol>
    );
  }
  if (block.type === 'bullets' && block.items) {
    return (
      <ul className="list-disc pl-5 space-y-1.5 text-xs text-[#15130f] leading-relaxed">
        {block.items.map((item, idx) => (
          <li key={idx}>{item}</li>
        ))}
      </ul>
    );
  }
  if (block.type === 'table' && block.headers && block.rows) {
    return (
      <div className="border border-[#e2dfd5] overflow-x-auto">
        <table className="w-full text-xs text-left border-collapse">
          <thead className="bg-[#f3f1e8] text-[#6a665e] border-b border-[#e2dfd5]">
            <tr>
              {block.headers.map((h, i) => (
                <th key={i} className="px-2.5 py-1.5 font-semibold border-r last:border-r-0 border-[#e2dfd5]">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#e2dfd5] bg-[#ffffff]">
            {block.rows.map((row, rIdx) => (
              <tr key={rIdx}>
                {row.map((cell, cIdx) => (
                  <td
                    key={cIdx}
                    className={`px-2.5 py-1.5 align-top border-r last:border-r-0 border-[#e2dfd5] ${
                      cIdx === 0 ? 'font-medium text-[#15130f] whitespace-nowrap' : 'text-[#15130f]'
                    }`}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return null;
}

export const ChmHelpViewer: React.FC<ChmHelpViewerProps> = ({ onDownloadHtml }) => {
  const chapters = useMemo(() => getHelpChapters(), []);
  const topicById = useMemo(() => new Map(HELP_TOPICS.map((t) => [t.id, t])), []);

  const [activeTopicId, setActiveTopicId] = useState<string>(HELP_TOPICS[0].id);
  const [sidebarTab, setSidebarTab] = useState<'toc' | 'search'>('toc');
  const [searchQuery, setSearchQuery] = useState('');
  const [openChapters, setOpenChapters] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const ch of chapters) init[ch.id] = true;
    return init;
  });

  const activeIndex = Math.max(
    0,
    HELP_TOPICS.findIndex((t) => t.id === activeTopicId)
  );
  const activeTopic = HELP_TOPICS[activeIndex] ?? HELP_TOPICS[0];
  const prevTopic = activeIndex > 0 ? HELP_TOPICS[activeIndex - 1] : null;
  const nextTopic = activeIndex < HELP_TOPICS.length - 1 ? HELP_TOPICS[activeIndex + 1] : null;

  const searchResults = useMemo(
    () => HELP_TOPICS.filter((t) => topicMatchesQuery(t, searchQuery)),
    [searchQuery]
  );

  const toggleChapter = (chapterId: string) => {
    setOpenChapters((prev) => ({ ...prev, [chapterId]: !prev[chapterId] }));
  };

  const handleDownloadStandalone = () => {
    if (onDownloadHtml) {
      onDownloadHtml();
      return;
    }
    const html = buildStandaloneHelpHtml();
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = HELP_MANUAL_FILENAME;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="border border-[#e2dfd5] bg-[#ffffff] flex flex-col min-h-[540px]">
      {/* Classic CHM Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[#f3f1e8] border-b border-[#e2dfd5]">
        <div className="flex items-center gap-1.5">
          <div className="flex items-center bg-[#ffffff] border border-[#e2dfd5] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setSidebarTab('toc')}
              className={`px-2 py-0.5 transition-colors ${
                sidebarTab === 'toc'
                  ? 'bg-[#684d5e] text-white font-medium'
                  : 'text-[#6a665e] hover:text-[#15130f]'
              }`}
            >
              Contenido
            </button>
            <button
              type="button"
              onClick={() => setSidebarTab('search')}
              className={`px-2 py-0.5 transition-colors ${
                sidebarTab === 'search'
                  ? 'bg-[#684d5e] text-white font-medium'
                  : 'text-[#6a665e] hover:text-[#15130f]'
              }`}
            >
              Buscar
            </button>
          </div>

          <div className="h-4 w-px bg-[#d8d5cc] mx-1" />

          <button
            type="button"
            disabled={!prevTopic}
            onClick={() => prevTopic && setActiveTopicId(prevTopic.id)}
            className="flex items-center gap-1 px-2 py-1 text-[11px] bg-[#ffffff] border border-[#e2dfd5] text-[#15130f] hover:border-[#684d5e] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            title={prevTopic ? `Anterior: ${prevTopic.title}` : 'Primer tema'}
          >
            <ChevronLeft className="w-3 h-3" />
            Anterior
          </button>
          <button
            type="button"
            disabled={!nextTopic}
            onClick={() => nextTopic && setActiveTopicId(nextTopic.id)}
            className="flex items-center gap-1 px-2 py-1 text-[11px] bg-[#ffffff] border border-[#e2dfd5] text-[#15130f] hover:border-[#684d5e] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            title={nextTopic ? `Siguiente: ${nextTopic.title}` : 'Último tema'}
          >
            Siguiente
            <ChevronRight className="w-3 h-3" />
          </button>
        </div>

        <button
          type="button"
          onClick={handleDownloadStandalone}
          className="flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium bg-[#684d5e] text-white hover:bg-[#553e4c] transition-colors"
          title="Descargar manual HTML autocontenido para leer sin conexión"
        >
          <Download className="w-3 h-3" />
          Descargar .html
        </button>
      </div>

      {/* Classic CHM Two-Pane Split: Left TOC/Search + Right Topic Page */}
      <div className="flex-1 flex flex-col md:flex-row min-h-0">
        {/* Left Navigation Pane */}
        <aside className="md:w-60 shrink-0 border-b md:border-b-0 md:border-r border-[#e2dfd5] bg-[#ffffff] flex flex-col">
          {sidebarTab === 'search' ? (
            <div className="p-2.5 space-y-2 flex-1 overflow-y-auto">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#6a665e] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Ej: SMILES, MMFF94, cLogP, hash..."
                  className="w-full bg-[#f3f1e8] border border-[#e2dfd5] pl-7 pr-2 py-1 text-xs text-[#15130f] placeholder:text-[#6a665e] focus:outline-none focus:border-[#684d5e]"
                  autoFocus
                />
              </div>
              <div className="text-[10px] font-mono text-[#6a665e]">
                {searchResults.length} {searchResults.length === 1 ? 'tema' : 'temas'}
              </div>
              <ul className="space-y-1">
                {searchResults.map((t) => {
                  const isActive = t.id === activeTopic.id;
                  return (
                    <li key={t.id}>
                      <button
                        type="button"
                        onClick={() => setActiveTopicId(t.id)}
                        className={`w-full text-left px-2 py-1.5 text-xs transition-colors border-l-2 ${
                          isActive
                            ? 'bg-[#f3f1e8] border-[#684d5e] text-[#684d5e] font-semibold'
                            : 'border-transparent text-[#15130f] hover:bg-[#f3f1e8]/70'
                        }`}
                      >
                        <div className="leading-snug">{t.title}</div>
                        <div className="text-[10px] font-mono text-[#6a665e] mt-0.5">{t.chapterTitle}</div>
                      </button>
                    </li>
                  );
                })}
                {searchResults.length === 0 && (
                  <li className="text-xs text-[#6a665e] py-3 text-center">Sin coincidencias.</li>
                )}
              </ul>
            </div>
          ) : (
            <nav className="p-2 flex-1 overflow-y-auto space-y-1" aria-label="Índice del manual">
              {chapters.map((ch) => {
                const isOpen = openChapters[ch.id] !== false;
                return (
                  <div key={ch.id}>
                    <button
                      type="button"
                      onClick={() => toggleChapter(ch.id)}
                      className="w-full flex items-center gap-1.5 px-1.5 py-1 text-left text-[11px] font-semibold text-[#15130f] hover:bg-[#f3f1e8] transition-colors"
                    >
                      {isOpen ? (
                        <ChevronDown className="w-3 h-3 text-[#684d5e] shrink-0" />
                      ) : (
                        <ChevronRight className="w-3 h-3 text-[#6a665e] shrink-0" />
                      )}
                      <BookOpen className="w-3 h-3 text-[#6a665e] shrink-0" />
                      <span className="truncate">{ch.title}</span>
                    </button>
                    {isOpen && (
                      <ul className="ml-3.5 pl-1.5 border-l border-[#e2dfd5] space-y-0.5 my-0.5">
                        {ch.topics.map((t) => {
                          const isActive = t.id === activeTopic.id;
                          return (
                            <li key={t.id}>
                              <button
                                type="button"
                                onClick={() => setActiveTopicId(t.id)}
                                className={`w-full flex items-start gap-1.5 px-2 py-1 text-left text-[11px] transition-colors ${
                                  isActive
                                    ? 'bg-[#f3f1e8] text-[#684d5e] font-semibold'
                                    : 'text-[#6a665e] hover:text-[#15130f] hover:bg-[#f3f1e8]/60'
                                }`}
                              >
                                <FileText className="w-3 h-3 shrink-0 mt-0.5 opacity-70" />
                                <span className="leading-snug">{t.title}</span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                );
              })}
            </nav>
          )}
        </aside>

        {/* Right Topic Content Pane */}
        <article className="flex-1 p-5 bg-[#ffffff] overflow-y-auto space-y-3.5">
          <div className="border-b border-[#e2dfd5] pb-2.5">
            <div className="text-[11px] font-mono text-[#6a665e]">{activeTopic.chapterTitle}</div>
            <h2 className="text-base font-semibold text-[#15130f] mt-0.5">{activeTopic.title}</h2>
            <p className="text-xs text-[#6a665e] mt-1">{activeTopic.summary}</p>
          </div>

          <div className="space-y-3">
            {activeTopic.blocks.map((block, idx) => (
              <RenderBlock key={idx} block={block} />
            ))}
          </div>

          {activeTopic.seeAlso && activeTopic.seeAlso.length > 0 && (
            <div className="pt-3 border-t border-[#e2dfd5] text-xs text-[#6a665e] flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-semibold text-[#15130f]">Véase también:</span>
              {activeTopic.seeAlso
                .map((id) => topicById.get(id))
                .filter((ref): ref is HelpTopic => Boolean(ref))
                .map((ref, idx) => (
                  <React.Fragment key={ref.id}>
                    {idx > 0 && <span className="text-[#d8d5cc]">·</span>}
                    <button
                      type="button"
                      onClick={() => setActiveTopicId(ref.id)}
                      className="text-[#684d5e] border-b border-[#63b4db] hover:text-[#15130f] transition-colors"
                    >
                      {ref.title}
                    </button>
                  </React.Fragment>
                ))}
            </div>
          )}

          <div className="pt-3 border-t border-[#d8d5cc] flex items-center justify-between gap-4 text-xs">
            <div>
              {prevTopic && (
                <button
                  type="button"
                  onClick={() => setActiveTopicId(prevTopic.id)}
                  className="text-[#684d5e] hover:text-[#15130f] transition-colors"
                >
                  ← {prevTopic.title}
                </button>
              )}
            </div>
            <div>
              {nextTopic && (
                <button
                  type="button"
                  onClick={() => setActiveTopicId(nextTopic.id)}
                  className="text-[#684d5e] hover:text-[#15130f] transition-colors"
                >
                  {nextTopic.title} →
                </button>
              )}
            </div>
          </div>
        </article>
      </div>
    </div>
  );
};
