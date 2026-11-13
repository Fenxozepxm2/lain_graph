import React, { useEffect, useMemo, useRef, useState } from 'react';
import { GROUP_DEFS, getGroup } from './Groups';
import { cleanLabel } from './Labels';
import type { LoadStatus } from './Usergraphdata';
import { FONT, THEME } from './Theme';
import type { Model, SourceStatus } from './Types';
import { Icon } from './Icon';

interface Props {
  domain: string;
  onDomainChange: (v: string) => void;
  onSubmit: () => void;
  onDemo: () => void;
  onCancel: () => void;
  status: LoadStatus;
  sources: Record<string, SourceStatus> | null;
  model: Model;
  visible: Set<string>;
  selectedId: string | null;
  onPick: (id: string) => void;
  onHide: () => void;
}

const chip = (ok: boolean): React.CSSProperties => ({
  padding: '3px 8px',
  fontSize: 11.5,
  borderRadius: 7,
  background: ok ? '#162219' : '#2a171b',
  border: `1px solid ${ok ? '#24452f' : '#5a2a33'}`,
  color: ok ? '#4cd18a' : '#ff6b78',
});

export function LeftPanel({
  domain,
  onDomainChange,
  onSubmit,
  onDemo,
  onCancel,
  status,
  sources,
  model,
  visible,
  selectedId,
  onPick,
  onHide,
}: Props) {
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const [elapsed, setElapsed] = useState(0);
  const rows = useRef(new Map<string, HTMLDivElement>());
  const lastScrolled = useRef<string | null>(null);

  /* таймер ожидания ответа */
  useEffect(() => {
    if (status.kind !== 'loading') return undefined;
    const t0 = performance.now();
    setElapsed(0);
    const id = window.setInterval(() => setElapsed((performance.now() - t0) / 1000), 200);
    return () => window.clearInterval(id);
  }, [status.kind]);

  /* группы в нужном порядке, внутри по алфавиту */
  const groups = useMemo(() => {
    const list: { id: string; title: string; color: string; ids: string[] }[] = [];
    const known = new Set(GROUP_DEFS.map((g) => g.id));
    const order = [...GROUP_DEFS.map((g) => g.id), ...[...model.byGroup.keys()].filter((g) => !known.has(g))];
    for (const gid of order) {
      const ids = model.byGroup.get(gid);
      if (!ids || ids.length === 0) continue;
      const def = getGroup(gid);
      const sorted = [...ids].sort((a, b) =>
        cleanLabel(model.nodes.get(a)?.label ?? a).localeCompare(cleanLabel(model.nodes.get(b)?.label ?? b), 'en', { numeric: true })
      );
      list.push({ id: gid, title: def.title, color: def.color, ids: sorted });
    }
    return list;
  }, [model]);

  /* выбранный узел раскрывает свою группу и прокручивает список к себе */
  useEffect(() => {
    if (!selectedId) return;
    const g = model.nodes.get(selectedId)?.group;
    if (g && !openGroups.has(g)) {
      setOpenGroups((s) => new Set(s).add(g));
      return;
    }
    if (lastScrolled.current !== selectedId) {
      const el = rows.current.get(selectedId);
      if (el) {
        el.scrollIntoView({ block: 'nearest' });
        lastScrolled.current = selectedId;
      }
    }
  }, [selectedId, openGroups, model]);

  const toggleGroup = (id: string) =>
    setOpenGroups((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const loading = status.kind === 'loading';
  const failed = sources ? Object.entries(sources).filter(([, s]) => !s.ok) : [];

  let statusText = '';
  let statusColor: string = THEME.muted;
  if (status.kind === 'loading') {
    statusText = `Запрос отправлен, ждём ответ… ${elapsed.toFixed(1)} с`;
    statusColor = '#f2c94c';
  } else if (status.kind === 'ok') {
    statusText = `Ответ за ${(status.ms / 1000).toFixed(1)} с · узлов: ${status.nodes} · ${status.at}`;
    statusColor = '#4cd18a';
  } else if (status.kind === 'error') {
    statusText = status.message;
    statusColor = '#ff6b78';
  }

  const btn: React.CSSProperties = {
    border: 'none',
    background: 'transparent',
    color: 'inherit',
    cursor: 'pointer',
    fontFamily: FONT,
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', color: THEME.text, fontFamily: FONT, fontSize: 13 }}>
      {/* строка поиска домена */}
      <div style={{ padding: 12, borderBottom: `1px solid ${THEME.border}`, display: 'grid', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div
            style={{
              flex: 1,
              minWidth: 0,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '0 10px',
              height: 36,
              borderRadius: 9,
              background: THEME.raised,
              border: `1px solid ${THEME.border}`,
            }}
          >
            <Icon name="search" size={15} color={THEME.muted} />
            <input
              value={domain}
              onChange={(e) => onDomainChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onSubmit();
              }}
              placeholder="Домен, например github.com"
              style={{
                flex: 1,
                minWidth: 0,
                background: 'transparent',
                border: 'none',
                outline: 'none',
                color: THEME.text,
                fontSize: 13.5,
                fontFamily: FONT,
              }}
            />
          </div>
          <button
            onClick={onSubmit}
            disabled={loading}
            style={{
              ...btn,
              height: 36,
              padding: '0 14px',
              borderRadius: 9,
              background: THEME.accent,
              color: '#1a1208',
              fontWeight: 700,
              opacity: loading ? 0.7 : 1,
            }}
          >
            {loading ? '…' : 'Найти'}
          </button>
          <button onClick={onHide} title="Скрыть меню" style={{ ...btn, width: 30, height: 36, color: THEME.muted }}>
            <Icon name="x" size={16} />
          </button>
        </div>

        {statusText && (
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, color: statusColor, fontSize: 12, lineHeight: 1.45 }}>
            <span style={{ flex: 1 }}>{statusText}</span>
            {loading && (
              <button onClick={onCancel} style={{ ...btn, color: THEME.muted, textDecoration: 'underline', fontSize: 12 }}>
                Отмена
              </button>
            )}
          </div>
        )}

        {sources && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {Object.entries(sources).map(([name, s]) => (
              <span key={name} title={s.message} style={chip(s.ok)}>
                {s.ok ? '✓' : '✕'} {name}
                {s.ms !== undefined && s.ms > 0 ? ` · ${(s.ms / 1000).toFixed(1)} с` : ''}
                {!s.ok && s.message ? ` · ${s.message}` : ''}
              </span>
            ))}
            {failed.length > 0 && <span style={{ fontSize: 11.5, color: '#f2c94c' }}>Граф неполный</span>}
          </div>
        )}

        <button onClick={onDemo} style={{ ...btn, justifySelf: 'start', color: THEME.muted, fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
          <Icon name="play" size={12} /> Демо-данные без сервера
        </button>
      </div>

      {/* список групп */}
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 8 }}>
        {groups.length === 0 && (
          <div style={{ padding: 12, color: THEME.dim, lineHeight: 1.6 }}>
            Введите домен и нажмите «Найти». Здесь появятся группы найденных объектов.
          </div>
        )}

        {groups.map((g) => {
          const open = openGroups.has(g.id);
          return (
            <div key={g.id} style={{ marginBottom: 2 }}>
              <button
                onClick={() => toggleGroup(g.id)}
                style={{
                  ...btn,
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 9,
                  padding: '8px 10px',
                  borderRadius: 8,
                  textAlign: 'left',
                  background: open ? THEME.raised : 'transparent',
                }}
              >
                <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} color={THEME.muted} />
                <span style={{ width: 10, height: 10, borderRadius: '50%', background: g.color, boxShadow: `0 0 8px ${g.color}`, flexShrink: 0 }} />
                <span style={{ flex: 1, fontWeight: 600 }}>{g.title}</span>
                <span style={{ color: THEME.muted, fontSize: 12 }}>{g.ids.length}</span>
              </button>

              {open && (
                <div style={{ padding: '2px 0 6px 20px' }}>
                  {g.ids.map((id) => {
                    const n = model.nodes.get(id);
                    if (!n) return null;
                    const active = id === selectedId;
                    const hidden = !visible.has(id);
                    return (
                      <div
                        key={id}
                        ref={(el) => {
                          if (el) rows.current.set(id, el);
                          else rows.current.delete(id);
                        }}
                        onClick={() => onPick(id)}
                        title={hidden ? 'Скрыт в графе: клик раскроет ветку и покажет узел' : cleanLabel(n.label)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          padding: '6px 10px',
                          borderRadius: 7,
                          cursor: 'pointer',
                          background: active ? THEME.accentSoft : 'transparent',
                          boxShadow: active ? `inset 2px 0 0 ${THEME.accent}` : 'none',
                          color: hidden ? THEME.muted : THEME.text,
                        }}
                      >
                        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {cleanLabel(n.label)}
                        </span>
                        {hidden && <span style={{ fontSize: 10.5, color: THEME.dim }}>скрыт</span>}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}