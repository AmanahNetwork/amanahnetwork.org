import { Link } from 'react-router-dom';
import orgConfig from '../../config/orgConfig';

export default function Timeline() {
  const milestones = orgConfig.milestones || [];

  return (
    <div className="py-24 px-6 md:px-12 lg:px-24 max-w-5xl mx-auto font-sans text-gray-800 leading-relaxed min-h-[75vh]">
      <header className="mb-16 pb-8 border-b-2 border-black">
        <div className="mb-4">
          <span className="text-[#284D3D] font-mono tracking-[0.2em] uppercase text-xs font-bold">
            Organizational Milestones
          </span>
          <span className="text-[#C5A059] font-mono tracking-[0.2em] uppercase text-xs font-bold ml-2">
            / Achievements
          </span>
        </div>
        <h1 className="text-4xl md:text-6xl font-black uppercase tracking-tighter leading-none mb-6">
          <span className="text-[#284D3D]">Achievements &</span>{' '}
          <span className="text-[#C5A059]">Milestones</span>
        </h1>
        <p className="text-sm font-mono uppercase tracking-widest text-gray-500">
          Documenting the historical progress and foundational declarations of {orgConfig.name}.
        </p>
      </header>

      <div className="space-y-12">
        {milestones.map((m, idx) => (
          <div
            key={idx}
            className="bg-gray-50 border-2 border-black p-8 md:p-12 shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] relative"
          >
            <div className="flex flex-wrap items-center justify-between gap-4 mb-6 border-b border-gray-200 pb-4">
              <span className="bg-[#284D3D] text-white px-4 py-1 font-mono text-xs font-bold uppercase tracking-widest">
                {m.date}
              </span>
              <span className="text-[#C5A059] font-mono text-xs font-bold uppercase tracking-widest">
                {m.badge}
              </span>
            </div>

            <h2 className="text-2xl font-black uppercase tracking-tight text-[#284D3D] mb-6">
              {m.title}
            </h2>

            <p className="text-base md:text-lg text-gray-800 leading-relaxed">{m.body}</p>
          </div>
        ))}
      </div>

      <footer className="mt-20 pt-8 border-t border-gray-200 flex flex-wrap justify-between items-center text-xs uppercase font-bold tracking-widest gap-4">
        <Link to="/vision" className="text-[#C5A059] hover:text-black transition-colors">
          Explore Vision & Mission
        </Link>
        <Link to="/" className="text-[#284D3D] hover:text-black transition-colors">
          Back to Home
        </Link>
      </footer>
    </div>
  );
}
