import React, { useEffect, useMemo } from 'react';
import {
  X,
  Users,
  FolderTree,
  Loader2,
  Award,
  Briefcase,
  Sparkles,
} from 'lucide-react';
import {
  CommitteeMember,
  Language,
  OrganizingCommittee,
  OrganizingSubCommittee,
} from '../../types';
import { CommitteeMemberAvatar } from './CommitteeMemberAvatar';

interface CommitteeStructureModalProps {
  committee: OrganizingCommittee;
  subCommittees: OrganizingSubCommittee[];
  members: CommitteeMember[];
  language: Language;
  isLoading?: boolean;
  onClose: () => void;
}

export const CommitteeStructureModal: React.FC<CommitteeStructureModalProps> = ({
  committee,
  subCommittees,
  members,
  language,
  isLoading = false,
  onClose,
}) => {
  const isBn = language === 'bn';

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  const committeeName = isBn && committee.nameBn ? committee.nameBn : committee.name;
  const committeeDesc =
    isBn && committee.descriptionBn ? committee.descriptionBn : committee.description;

  // Group active, visible members under this parent committee
  const scopedMembers = useMemo(() => {
    return members
      .filter(
        (m) =>
          (m.committeeId || 'ORG-CENTRAL') === committee.id &&
          m.isActive !== false &&
          m.isVisible !== false
      )
      .sort((a, b) => (a.order || 0) - (b.order || 0));
  }, [members, committee.id]);

  const mainMembers = useMemo(
    () => scopedMembers.filter((m) => !m.subCommitteeId),
    [scopedMembers]
  );

  const groupedSubCommittees = useMemo(() => {
    const visibleSubs = subCommittees
      .filter(
        (sc) =>
          sc.committeeId === committee.id &&
          sc.isActive !== false &&
          sc.isVisible !== false
      )
      .sort((a, b) => (a.order || 0) - (b.order || 0));

    return visibleSubs.map((sc) => ({
      subCommittee: sc,
      members: scopedMembers.filter((m) => m.subCommitteeId === sc.id),
    }));
  }, [subCommittees, scopedMembers, committee.id]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="committee-modal-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/65 backdrop-blur-xs transition-opacity"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white w-full sm:max-w-4xl rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 flex flex-col max-h-[92vh] sm:max-h-[88vh] overflow-hidden animate-scale-up">
        {/* Sticky Header */}
        <div className="px-5 py-4 sm:px-7 sm:py-5 bg-gradient-to-r from-slate-900 via-sky-950 to-slate-900 text-white flex items-start justify-between gap-4 shrink-0">
          <div className="space-y-1.5 min-w-0">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-500/20 text-sky-300 border border-sky-400/30 text-[11px] font-bold">
              <Sparkles className="w-3 h-3" />
              <span>{isBn ? 'কমিটির পূর্ণাঙ্গ কাঠামো' : 'Complete Committee Structure'}</span>
            </div>
            <h3
              id="committee-modal-title"
              className="text-lg sm:text-2xl font-extrabold tracking-tight leading-snug"
            >
              {committeeName}
            </h3>
            {committeeDesc && (
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-2xl">
                {committeeDesc}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-sky-200 font-semibold">
              <span className="inline-flex items-center gap-1 bg-white/10 px-2.5 py-0.5 rounded-full">
                <FolderTree className="w-3 h-3" />
                {groupedSubCommittees.length}{' '}
                {isBn ? 'সাব-কমিটি' : groupedSubCommittees.length === 1 ? 'Sub-Committee' : 'Sub-Committees'}
              </span>
              <span className="inline-flex items-center gap-1 bg-white/10 px-2.5 py-0.5 rounded-full">
                <Users className="w-3 h-3" />
                {scopedMembers.length} {isBn ? 'সদস্য' : scopedMembers.length === 1 ? 'Member' : 'Members'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={isBn ? 'বন্ধ করুন' : 'Close committee details'}
            className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors shrink-0 cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-sky-400"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6 bg-slate-50/50">
          {isLoading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-500">
              <Loader2 className="w-7 h-7 animate-spin text-[#0284C7]" />
              <span className="text-xs sm:text-sm font-semibold">
                {isBn ? 'কমিটির তথ্য লোড হচ্ছে...' : 'Loading committee members...'}
              </span>
            </div>
          ) : scopedMembers.length === 0 && groupedSubCommittees.length === 0 ? (
            <div className="py-16 text-center space-y-2.5 bg-white rounded-2xl border border-dashed border-slate-200">
              <Users className="w-9 h-9 text-slate-300 mx-auto" />
              <p className="text-sm font-bold text-slate-700">
                {isBn ? 'এই কমিটিতে এখনো কোনো সদস্য যুক্ত করা হয়নি।' : 'No public members listed in this committee yet.'}
              </p>
              <p className="text-xs text-slate-500">
                {isBn
                  ? 'পরবর্তীতে নতুন সদস্য ও সাব-কমিটি যুক্ত হলে এখানে দেখা যাবে।'
                  : 'Sub-committees and assigned members will appear here once published.'}
              </p>
            </div>
          ) : (
            <>
              {/* Main / Core Committee Members */}
              {mainMembers.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200/80">
                    <div className="flex items-center gap-2">
                      <Award className="w-4 h-4 text-[#0284C7]" />
                      <h4 className="font-extrabold text-slate-900 text-sm sm:text-base">
                        {isBn ? 'মূল কমিটি ও নেতৃত্ব' : 'Main Committee Leadership'}
                      </h4>
                    </div>
                    <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-sky-100 text-[#0284C7]">
                      {mainMembers.length}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {mainMembers.map((member) => (
                      <ModalMemberRowCard key={member.id} member={member} language={language} />
                    ))}
                  </div>
                </div>
              )}

              {/* Sub-Committees Grouped by Name */}
              {groupedSubCommittees.map(({ subCommittee, members: subMembers }) => {
                const subTitle =
                  isBn && subCommittee.nameBn ? subCommittee.nameBn : subCommittee.name;
                const subDesc =
                  isBn && subCommittee.descriptionBn
                    ? subCommittee.descriptionBn
                    : subCommittee.description;

                return (
                  <div
                    key={subCommittee.id}
                    className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 sm:p-5 space-y-3.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b border-slate-100">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-[#0284C7]" />
                          <h4 className="font-extrabold text-slate-900 text-sm sm:text-base">
                            {subTitle}
                          </h4>
                        </div>
                        {subDesc && (
                          <p className="text-xs text-slate-500 pl-4">{subDesc}</p>
                        )}
                      </div>
                      <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200/80">
                        {subMembers.length} {isBn ? 'জন' : subMembers.length === 1 ? 'Member' : 'Members'}
                      </span>
                    </div>

                    {subMembers.length === 0 ? (
                      <p className="text-xs text-slate-400 italic py-2">
                        {isBn ? 'এই সাব-কমিটিতে এখনো কোনো সদস্য নেই।' : 'No members assigned to this sub-committee yet.'}
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {subMembers.map((member) => (
                          <ModalMemberRowCard key={member.id} member={member} language={language} />
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="px-5 py-3.5 sm:px-7 border-t border-slate-200 bg-white flex items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] text-slate-500">
            {isBn
              ? 'ব্যক্তিগত ফোন নম্বর গোপন রাখা হয়েছে'
              : 'Member contact phone numbers are kept private'}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer transition-colors"
          >
            {isBn ? 'বন্ধ করুন' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );
};

const ModalMemberRowCard: React.FC<{ member: CommitteeMember; language: Language }> = ({
  member,
  language,
}) => {
  const isBn = language === 'bn';
  const name = isBn && member.nameBn ? member.nameBn : member.name;
  const designation =
    isBn && member.roleBn
      ? member.roleBn
      : member.designation || member.role;
  const responsibility =
    isBn && (member.responsibilityBn || member.descBn)
      ? member.responsibilityBn || member.descBn
      : member.responsibility || member.desc;

  return (
    <div className="p-3.5 rounded-2xl border border-slate-200/80 bg-slate-50/50 hover:bg-white hover:border-sky-200 transition-all flex items-start gap-3">
      <div className="w-12 h-12 rounded-full overflow-hidden border-2 border-[#0284C7]/80 shrink-0 bg-white shadow-2xs">
        <CommitteeMemberAvatar src={member.img} name={name} />
      </div>

      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <h5 className="font-extrabold text-slate-900 text-xs sm:text-sm leading-snug">
            {name}
          </h5>
          {member.batch && (
            <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-slate-900 text-white">
              {member.batch}
            </span>
          )}
          {member.year && member.year !== member.batch && (
            <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-sky-100 text-[#0284C7]">
              {member.year}
            </span>
          )}
        </div>

        <div className="text-xs font-bold text-[#0284C7]">{designation}</div>

        {responsibility && (
          <p className="text-[11px] sm:text-xs text-slate-600 leading-relaxed flex items-start gap-1">
            <Briefcase className="w-3 h-3 text-slate-400 shrink-0 mt-0.5" />
            <span>{responsibility}</span>
          </p>
        )}
      </div>
    </div>
  );
};
