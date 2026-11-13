import React, { useCallback, useMemo, useRef, useState } from 'react';
import type { CanvasApi, FocusRequest } from './Graphcanvas';
import { GraphCanvas } from './Graphcanvas';
import { Icon } from './Icon';
import { LeftPanel } from './Leftpanel';
import { RightPanel } from './Rightpanel';
import { TopControls } from './Topcontrols';
import { allExpandable, ancestors, buildModel, defaultExpanded, EMPTY_MODEL, visibleKids } from './Models';
import { useGraphData } from './Usergraphdata';
import { FONT, LEFT_W, RIGHT_W, THEME } from './Theme';
import type { LayoutMode } from './Types';

const drawerBtn: React.CSSProperties = {
  position: 'absolute',
  top: 12,
  width: 36,
  height: 36,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: 10,
  border: `1px solid ${THEME.border}`,
  background: 'rgba(21,26,33,0.92)',
  color: '#aab4c3',
  cursor: 'pointer',
  zIndex: 6,
};

export default function App() {
  const { raw, status, load, loadDemo, cancel } = useGraphData();
  const [domain, setDomain] = useState('github.com');
  const [mode, setMode] = useState<LayoutMode>('tree');
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focus, setFocus] = useState<FocusRequest | null>(null);
  const apiRef = useRef<CanvasApi | null>(null);

  const model = useMemo(() => (raw ? buildModel(raw) : EMPTY_MODEL), [raw]);
  const sources = raw?.meta?.sources ?? null;

  // при новых данных сбрасываем раскрытие и выделение (без лишнего кадра с устаревшим состоянием)
  const [expanded, setExpanded] = useState<Set<string>>(() => defaultExpanded(model));
  const [prevModel, setPrevModel] = useState(model);
  if (prevModel !== model) {
    setPrevModel(model);
    setExpanded(defaultExpanded(model));
    setSelectedId(null);
    setFocus(null);
  }

  const visible = useMemo(() => visibleKids(model, expanded).visible, [model, expanded]);

  /* клик по узлу в графе: подсветить связи, повторный клик снимает подсветку */
  const handleNodeClick = useCallback((id: string) => {
    setSelectedId((prev) => (prev === id ? null : id));
  }, []);

  const handleBackgroundClick = useCallback(() => setSelectedId(null), []);

  const toggleExpand = useCallback((id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  /* клик по узлу в списке: раскрыть путь до него, выделить и показать на графе */
  const reveal = useCallback(
    (id: string) => {
      setExpanded((prev) => {
        const next = new Set(prev);
        for (const a of ancestors(model, id)) next.add(a);
        return next;
      });
      setSelectedId(id);
      setFocus({ id, n: Date.now() });
    },
    [model]
  );

  const empty = model.nodes.size === 0;

  const drawer = (open: boolean, width: number, side: 'left' | 'right'): React.CSSProperties => ({
    width: open ? width : 0,
    flexShrink: 0,
    overflow: 'hidden',
    background: THEME.panel,
    borderRight: side === 'left' && open ? `1px solid ${THEME.border}` : 'none',
    borderLeft: side === 'right' && open ? `1px solid ${THEME.border}` : 'none',
    transition: 'width 0.25s ease',
  });

  return (
    <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, display: 'flex', background: THEME.bg, fontFamily: FONT }}>
      <style>{`
        *::-webkit-scrollbar { width: 8px; height: 8px }
        *::-webkit-scrollbar-thumb { background: #2a323d; border-radius: 4px }
        button:focus-visible, input:focus-visible { outline: 1px solid ${THEME.accent} }
      `}</style>

      {/* левое выдвижное меню */}
      <aside style={drawer(leftOpen, LEFT_W, 'left')}>
        <div style={{ width: LEFT_W, height: '100%' }}>
          <LeftPanel
            domain={domain}
            onDomainChange={setDomain}
            onSubmit={() => void load(domain)}
            onDemo={loadDemo}
            onCancel={cancel}
            status={status}
            sources={sources}
            model={model}
            visible={visible}
            selectedId={selectedId}
            onPick={reveal}
            onHide={() => setLeftOpen(false)}
          />
        </div>
      </aside>

      {/* холст */}
      <main style={{ position: 'relative', flex: 1, minWidth: 0 }}>
        <GraphCanvas
          model={model}
          expanded={expanded}
          selectedId={selectedId}
          mode={mode}
          focusRequest={focus}
          apiRef={apiRef}
          onNodeClick={handleNodeClick}
          onToggle={toggleExpand}
          onBackgroundClick={handleBackgroundClick}
        />

        {!leftOpen && (
          <button style={{ ...drawerBtn, left: 12 }} onClick={() => setLeftOpen(true)} title="Открыть меню">
            <Icon name="menu" size={17} />
          </button>
        )}
        {!rightOpen && (
          <button style={{ ...drawerBtn, right: 12 }} onClick={() => setRightOpen(true)} title="Открыть информацию об узле">
            <Icon name="info" size={17} />
          </button>
        )}

        <div style={{ position: 'absolute', top: 12, left: 0, right: 0, display: 'flex', justifyContent: 'center', pointerEvents: 'none', zIndex: 5 }}>
          <div style={{ pointerEvents: 'auto' }}>
            <TopControls
              mode={mode}
              onMode={setMode}
              onFit={() => apiRef.current?.fit()}
              onZoomIn={() => apiRef.current?.zoomBy(1.4)}
              onZoomOut={() => apiRef.current?.zoomBy(1 / 1.4)}
              onExpandAll={() => setExpanded(allExpandable(model))}
              onCollapseAll={() => setExpanded(new Set(model.roots))}
            />
          </div>
        </div>

        {empty && (
          <div
            style={{
              position: 'absolute',
              top: '50%',
              left: '50%',
              transform: 'translate(-50%, -50%)',
              textAlign: 'center',
              color: THEME.dim,
              lineHeight: 1.7,
              pointerEvents: 'none',
            }}
          >
            Введите домен в меню слева и нажмите «Найти».
            <br />
            Без сервера можно открыть демо-данные.
          </div>
        )}
      </main>

      {/* правое выдвижное меню */}
      <aside style={drawer(rightOpen, RIGHT_W, 'right')}>
        <div style={{ width: RIGHT_W, height: '100%' }}>
          <RightPanel model={model} visible={visible} selectedId={selectedId} onPick={reveal} onHide={() => setRightOpen(false)} />
        </div>
      </aside>
    </div>
  );
}