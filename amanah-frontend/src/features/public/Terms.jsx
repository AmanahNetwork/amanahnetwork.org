import { Link } from 'react-router-dom';
import orgConfig from '../../config/orgConfig';
import TermsSections from './termsSections';

// NOTE: DRAFT_FOR_LAWYER — Legal prose must be reviewed by qualified counsel before commercial sale.
export default function Terms() {
  const { legal } = orgConfig;
  const contactEmail = orgConfig.contactEmail || orgConfig.grievanceEmail;
  const grievanceEmail = orgConfig.grievanceEmail || orgConfig.contactEmail;
  return (
    <div className="py-24 px-6 md:px-12 lg:px-24 max-w-5xl mx-auto font-sans text-gray-800 leading-relaxed">
      {/* Page Header */}
      <header className="mb-16 pb-8 border-b-2 border-black">
        <div className="mb-4">
          <span className="text-[#284D3D] font-mono tracking-[0.2em] uppercase text-xs font-bold">
            {orgConfig.shortName} Governance
          </span>
          <span className="text-[#8a6a26] font-mono tracking-[0.2em] uppercase text-xs font-bold ml-2">
            / Audit & Legal
          </span>
        </div>
        <h1 className="text-4xl md:text-6xl font-black uppercase tracking-tighter leading-none mb-6">
          <span className="text-[#284D3D]">Terms &</span>{' '}
          <span className="text-[#8a6a26]">Conditions</span>
        </h1>
        <p className="text-sm font-mono uppercase tracking-widest text-gray-500">
          Last Updated: {legal?.lastUpdated || 'Pending Review'}
        </p>
      </header>

      {/* Preamble / Welcome Box */}
      <div className="bg-gray-50 border-l-4 border-[#C5A059] p-6 md:p-8 mb-12 space-y-4">
        <p className="text-base text-gray-800 font-medium leading-relaxed">
          Welcome to <strong>{orgConfig.name}</strong>. {legal?.entitySummary}
        </p>
        <p className="text-sm text-gray-600 leading-relaxed">
          These Terms and Conditions ("Terms") govern your access to and use of our website located
          at{' '}
          <a
            href={orgConfig.websiteUrl || '/'}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#284D3D] font-bold underline"
          >
            {orgConfig.domain || orgConfig.name}
          </a>
          , including any donations made, services availed, or content accessed through it. By
          accessing or using this Website, you agree to be bound by these Terms, and if you do not
          agree, please discontinue use of the Website.
        </p>
      </div>

      {/* Terms Sections in Full Sentences */}
      <TermsSections contactEmail={contactEmail} grievanceEmail={grievanceEmail} />

      {/* Navigation Footer */}
      <div className="mt-16 pt-8 border-t border-gray-200 flex flex-wrap justify-between items-center text-xs uppercase font-bold tracking-widest gap-4">
        <Link to="/privacy" className="text-[#8a6a26] hover:text-black transition-colors">
          View Privacy Policy
        </Link>
        <Link to="/contact" className="text-[#284D3D] hover:text-black transition-colors">
          Contact Support
        </Link>
      </div>
    </div>
  );
}
