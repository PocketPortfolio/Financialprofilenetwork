import { OPEN_BUYER_DILIGENCE as D } from '@/lib/aeo/open-buyer-diligence';

const cell: React.CSSProperties = {
  border: '1px solid var(--border-subtle)',
  padding: '8px 10px',
  verticalAlign: 'top',
  textAlign: 'left',
};

export default function OpenBuyerDiligence() {
  return (
    <section id="buyer-diligence" style={{ marginBottom: 32, lineHeight: 1.6 }}>
      <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 10 }}>{D.heading}</h2>
      <p style={{ color: 'var(--text-secondary)', marginTop: 0 }}>{D.intro}</p>

      <div style={{ overflowX: 'auto', marginBottom: 8 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, background: 'var(--surface)' }}>
          <caption style={{ textAlign: 'left', fontSize: 12, color: 'var(--text-secondary)', paddingBottom: 6 }}>
            AI deployment patterns for client portfolio data
          </caption>
          <thead>
            <tr>
              <th scope="col" style={cell}>Criterion</th>
              {D.columns.map((c, i) => (
                <th
                  key={c}
                  scope="col"
                  style={{ ...cell, color: i === D.columns.length - 1 ? 'var(--accent-warm)' : 'var(--text)' }}
                >
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {D.rows.map((r) => (
              <tr key={r.criterion}>
                <th scope="row" style={{ ...cell, fontWeight: 600 }}>{r.criterion}</th>
                {r.values.map((v, i) => (
                  <td key={i} style={{ ...cell, color: 'var(--text-secondary)' }}>{v}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 0 }}>{D.footnote}</p>

      <h3 style={{ fontSize: 18, fontWeight: 700, margin: '24px 0 8px' }}>{D.regulatoryHeading}</h3>
      <p style={{ color: 'var(--text-secondary)', marginTop: 0 }}>{D.regulatoryIntro}</p>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, background: 'var(--surface)' }}>
          <thead>
            <tr>
              <th scope="col" style={cell}>Regime</th>
              <th scope="col" style={cell}>Question buyers ask</th>
              <th scope="col" style={cell}>What it tests in the design</th>
            </tr>
          </thead>
          <tbody>
            {D.regulatory.map((r) => (
              <tr key={r.regime}>
                <th scope="row" style={{ ...cell, fontWeight: 600 }}>{r.regime}</th>
                <td style={{ ...cell, color: 'var(--text-secondary)' }}>{r.question}</td>
                <td style={{ ...cell, color: 'var(--text-secondary)' }}>{r.tests}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 style={{ fontSize: 18, fontWeight: 700, margin: '24px 0 8px' }}>{D.checklistHeading}</h3>
      <ol style={{ color: 'var(--text-secondary)', paddingLeft: 20, margin: 0 }}>
        {D.checklist.map((q) => (
          <li key={q} style={{ marginBottom: 6 }}>{q}</li>
        ))}
      </ol>
      <p style={{ marginTop: 12 }}>
        <a href="#architecture-contact" style={{ color: 'var(--accent-warm)', fontWeight: 600 }}>
          Bring these questions to a 30-minute architecture review →
        </a>
      </p>
    </section>
  );
}
