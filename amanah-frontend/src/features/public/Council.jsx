import orgConfig from '../../config/orgConfig';

const localPhotos = import.meta.glob('../../assets/*.webp', { eager: true, import: 'default' });

/**
 * @param {{ photoUrl?: string; photoKey?: string }} member
 * @returns {string}
 */
const resolvePhoto = (member) => {
  if (member.photoUrl) return member.photoUrl;
  if (member.photoKey) {
    const match = Object.entries(localPhotos).find(([filePath]) =>
      filePath.endsWith(`/${member.photoKey}.webp`)
    );
    if (match && typeof match[1] === 'string') return match[1];
  }
  return '';
};

export default function Council() {
  const members = orgConfig.leadership || [];

  return (
    <div className="py-24 px-6 md:px-12 lg:px-24">
      <header className="mb-16">
        <span className="text-[#284D3D] font-mono tracking-[0.2em] uppercase text-xs mb-4 block">
          Leadership
        </span>
        <h2 className="text-4xl md:text-6xl font-black uppercase tracking-tighter">
          <span className="text-[#284D3D]">Executive</span>
          <span className="text-[#C5A059] ml-3">Council.</span>
        </h2>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
        {members.map((m, index) => {
          const src = resolvePhoto(m);
          return (
            <div
              key={index}
              className="border-2 border-black p-6 group hover:border-[#284D3D] transition-colors duration-300"
            >
              <div className="w-full aspect-[3/4] mb-6 overflow-hidden border-b-2 border-black bg-gray-100 flex items-center justify-center">
                {src ? (
                  <img
                    src={src}
                    alt={m.name}
                    loading={index < 3 ? 'eager' : 'lazy'}
                    decoding="async"
                    className={`w-full h-full object-cover ${m.objectPos || 'object-center'}`}
                  />
                ) : (
                  <span className="font-mono text-4xl font-black text-gray-400">
                    {String(m.name || '?')
                      .slice(0, 1)
                      .toUpperCase()}
                  </span>
                )}
              </div>

              <h3 className="text-xl font-black uppercase tracking-tighter mb-1">{m.name}</h3>
              <p className="text-[#C5A059] font-bold text-xs uppercase tracking-widest mb-4">
                {m.role}
              </p>
              <p className="text-gray-600 text-sm leading-relaxed">{m.bio}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
