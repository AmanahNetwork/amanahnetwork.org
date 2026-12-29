import { Link } from 'react-router-dom';
import orgConfig from '../../config/orgConfig';

export default function Vision() {
  const { vision } = orgConfig;

  return (
    <div className="min-h-screen bg-white text-black font-sans py-24 px-6 md:px-12 lg:px-24">
      <div className="max-w-4xl">
        <header className="mb-20">
          <span className="text-[#8a6a26] font-mono tracking-[0.2em] uppercase text-xs font-bold mb-4 block">
            {vision?.badge || 'Our Purpose'}
          </span>
          <h1 className="text-5xl md:text-8xl font-black uppercase tracking-tighter leading-[0.9] mb-10">
            Vision &<br /> Mission.
          </h1>
          <p className="text-lg md:text-xl text-gray-600 leading-relaxed max-w-2xl">
            {vision?.subtitle}
          </p>
        </header>

        <section className="mb-20">
          <h2 className="text-3xl md:text-5xl font-black uppercase tracking-tighter text-[#284D3D] mb-8">
            {vision?.missionHeading || 'Our Mission'}
          </h2>
          <div className="space-y-6 text-lg md:text-xl text-gray-800 leading-relaxed">
            {(vision?.missionParagraphs || []).map((p, idx) => (
              <p key={idx}>{p}</p>
            ))}
          </div>
        </section>

        <section className="mb-20">
          <h2 className="text-3xl md:text-5xl font-black uppercase tracking-tighter text-[#284D3D] mb-8">
            {vision?.visionHeading || 'Our Vision'}
          </h2>
          <div className="space-y-6 text-lg md:text-xl text-gray-800 leading-relaxed">
            {(vision?.visionParagraphs || []).map((p, idx) => (
              <p key={idx}>{p}</p>
            ))}
          </div>
        </section>

        <footer className="mt-24 pt-12 border-t border-gray-100">
          <Link
            to="/"
            className="text-[#8a6a26] font-bold uppercase tracking-[0.2em] hover:text-[#284D3D] transition-colors"
          >
            Back to Home
          </Link>
        </footer>
      </div>
    </div>
  );
}
