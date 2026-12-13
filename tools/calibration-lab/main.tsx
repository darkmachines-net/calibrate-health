/** @file Browser-only Plan check preview using synthetic local dates and the production summary and card. */

import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { summarizeTracking } from '../../backend/src/services/planCheckSummary';
import { PlanCheckCardView } from '../../mobile/src/components/PlanCheckCardView';
import { scenarios, trackingEvidence } from './history.mjs';

const requested = new URLSearchParams(window.location.search).get('scenario');
const initial = scenarios.find(scenario => scenario.id === requested) ?? scenarios[0];

function preview(input: unknown) {
    return {
        ...summarizeTracking(trackingEvidence(input)),
        weeklyReports: [],
        weeklyReportsEnabled: false
    };
}

function LabApp() {
    const [selected, setSelected] = useState<typeof initial | null>(initial);
    const [historyInput, setHistoryInput] = useState(() => JSON.stringify(initial.input, null, 2));
    const [summary, setSummary] = useState(() => preview(initial.input));
    const [error, setError] = useState('');

    function selectScenario(id: string) {
        const next = scenarios.find(scenario => scenario.id === id) ?? null;
        setSelected(next);
        setError('');
        const url = new URL(window.location.href);
        if (next) {
            setHistoryInput(JSON.stringify(next.input, null, 2));
            setSummary(preview(next.input));
            url.searchParams.set('scenario', next.id);
        } else {
            url.searchParams.delete('scenario');
        }
        window.history.replaceState(null, '', url);
    }

    function refresh() {
        try {
            setSummary(preview(JSON.parse(historyInput)));
            setError('');
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Invalid tracking history.');
        }
    }

    return (
        <main>
            <header>
                <div>
                    <span className="eyebrow">Development tool</span>
                    <h1>Plan check lab</h1>
                    <p>Explore progress summaries with synthetic tracking histories. Changes stay in this browser.</p>
                </div>
                <div className="scenario-control">
                    <label htmlFor="preset-history">Preset history</label>
                    <select
                        id="preset-history"
                        value={selected?.id ?? ''}
                        onChange={(event) => selectScenario(event.target.value)}
                    >
                        {!selected && <option value="">Custom history</option>}
                        {scenarios.map((scenario) => (
                            <option key={scenario.id} value={scenario.id}>{scenario.name}</option>
                        ))}
                    </select>
                    <span className="scenario-description">{selected?.description ?? 'Custom history. Select a preset to reset.'}</span>
                </div>
            </header>

            <section className="preview-panel" aria-labelledby="preview-title">
                <div className="preview-heading">
                    <div>
                        <span className="eyebrow">Shared product component</span>
                        <h2 id="preview-title">End-user preview</h2>
                        <p>This is the descriptive Plan check shown on Progress. Edit the history to explore duration, sparse logging and stale weigh-ins.</p>
                    </div>
                    <span className="preview-state">Live preview</span>
                </div>
                <div className="product-preview">
                    <SafeAreaProvider>
                        <PlanCheckCardView status={summary} />
                    </SafeAreaProvider>
                </div>
            </section>

            <section className="workspace" aria-label="Plan check diagnostics">
                <article className="panel editor">
                    <div className="panel-heading">
                        <div>
                            <h2>History input</h2>
                            <p>Use kilograms for readings. Set calories to null for days without entries.</p>
                        </div>
                        <button type="button" onClick={refresh}>Refresh preview</button>
                    </div>
                    {error && <div className="error" role="alert">{error}</div>}
                    <textarea
                        aria-label="Tracking history JSON"
                        value={historyInput}
                        spellCheck={false}
                        onChange={(event) => {
                            if (selected) selectScenario('');
                            setHistoryInput(event.target.value);
                        }}
                    />
                </article>

                <article className="panel result">
                    <div className="panel-heading">
                        <div>
                            <h2>Plan check summary</h2>
                            <p>The last valid summary shown in the preview.</p>
                        </div>
                    </div>
                    <pre>{JSON.stringify(summary, null, 2)}</pre>
                </article>
            </section>
        </main>
    );
}

const root = document.getElementById('root');
if (!root) throw new Error('Plan check lab root was not found.');
createRoot(root).render(<LabApp />);
