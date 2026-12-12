import { WIDGET_TYPES, newWidget, type DashboardWidget, type ThreadRow, type WidgetType } from '@findingtrail/domain';
import { WidgetView } from './WidgetView';
import { WIDGET_INFO } from './widgetMeta';

/** Every widget type with a short description and a live preview; picking one adds it with its default options. */
export function WidgetGallery({
  rows,
  taken,
  onPick,
  onClose,
}: {
  rows: ThreadRow[];
  taken: string[];
  onPick: (w: DashboardWidget) => void;
  onClose: () => void;
}) {
  return (
    <section className="panel widget-gallery" aria-label="Add a widget">
      <div className="widget-gallery-head">
        <h4>Add a widget</h4>
        <button type="button" className="btn-link" onClick={onClose}>Close</button>
      </div>
      <ul className="widget-gallery-list">
        {WIDGET_TYPES.map((type: WidgetType) => {
          const sample = newWidget(type, taken);
          return (
            <li key={type} className="widget-gallery-item">
              <span className="widget-gallery-text">
                <strong>{WIDGET_INFO[type].label}</strong>
                <span className="panel-note">{WIDGET_INFO[type].description}</span>
              </span>
              {/* A look at the widget with your data; not interactive (its links would navigate away). */}
              <div className="widget-gallery-preview" aria-hidden="true" inert>
                <WidgetView widget={sample} rows={rows} />
              </div>
              <button type="button" onClick={() => onPick(sample)} aria-label={`Add ${WIDGET_INFO[type].label}`}>Add</button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
