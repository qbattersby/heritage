/* Modified 2026-12-29. AGPL-3.0-only. */
import { gql, type TypedDocumentNode } from '@apollo/client';
import { useId, useLayoutEffect, useRef } from 'react';
import type { Pedigree, Sex, UnionType } from '../../generated/graphql';
import { useI18n } from '../../lib/i18n';
import type { TreeUnion } from '../tree2d/layout';
import './family-review.css';

interface FamilySnapshot {
  treeId: string;
  unionId: string;
  expectedPartners: string[];
  expectedChildren: string[];
  confirmedShared: boolean;
}

export type RelativeKind = 'CHILD' | 'PARENT' | 'SIBLING' | 'PARTNER';

export interface LinkInput extends FamilySnapshot {
  anchorId: string;
  personId: string;
  kind: RelativeKind;
  newPerson: boolean;
  newFamily: boolean;
  firstName?: string;
  lastName?: string;
  sex?: Sex;
  pedigree?: Pedigree;
  anchorPedigree?: Pedigree;
  unionType?: UnionType;
}

export interface ReviseInput extends FamilySnapshot {
  action: 'REMOVE_PARENT' | 'REMOVE_CHILD' | 'REMOVE_PARTNER' | 'DELETE_FAMILY';
  partnerId?: string;
  childId?: string;
}

export function snapshot(treeId: string, group: TreeUnion): FamilySnapshot {
  return {
    treeId, unionId: group.id,
    expectedPartners: [...group.partnerIds],
    expectedChildren: [...group.childIds],
    confirmedShared: false,
  };
}

export const LINK_RELATIVE: TypedDocumentNode<{linkRelative: string}, {input: LinkInput}> = gql`
  mutation LinkRelative($input: LinkRelativeInput!) {
    linkRelative(input: $input)
  }
`;
export const REVISE_FAMILY: TypedDocumentNode<{reviseFamily: boolean}, {input: ReviseInput}> = gql`
  mutation ReviseFamily($input: ReviseFamilyInput!) {
    reviseFamily(input: $input)
  }
`;

export interface Review {
  heading: string;
  details: string[];
  action: string;
  onAccept(): void;
}

export function FamilyReview({ review, onCancel }: { review: Review; onCancel(): void }) {
  const { t } = useI18n();
  const title = useId();
  const body = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const current = dialog.current!;
    current.showModal();
    current.querySelector('button')?.focus();
    return () => current.close();
  }, []);
  return (
    <dialog className="family-search family-review" ref={dialog} aria-labelledby={title}
      aria-describedby={body} onCancel={onCancel} onKeyDown={event => event.stopPropagation()}>
      <div>
        <h2 id={title}>{review.heading}</h2>
        <div id={body}>
          {review.details.map((message, i) => <p key={i}>{message}</p>)}
        </div>
        <div className="relationship-actions">
          <button type="button" onClick={onCancel}>{t('cancel')}</button>
          <button type="button" className="family-primary" onClick={review.onAccept}>{review.action}</button>
        </div>
      </div>
    </dialog>
  );
}
