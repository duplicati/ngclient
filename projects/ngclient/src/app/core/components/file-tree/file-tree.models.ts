import type { TreeNodeDto } from '../../openapi';

export enum TreeEvalEnum {
  ExcludedByParent = -2,
  Excluded = -1,
  None = 0,
  Included = 1,
  IncludedByParent = 2,
}

export const getInheritedExclusionState = (
  parentState: TreeEvalEnum | null | undefined
): TreeEvalEnum.ExcludedByParent | null => {
  if (parentState === TreeEvalEnum.Excluded || parentState === TreeEvalEnum.ExcludedByParent) {
    return TreeEvalEnum.ExcludedByParent;
  }

  return null;
};

export type TreeNode = TreeNodeDto & {
  accepted?: boolean;
  parentPath: string;
  isLoadMore?: boolean;
  loadMoreOffset?: number | null;
  /** A load more row that shows more of what is already loaded, without asking the server. */
  isShowMore?: boolean;
  /** Last-modified timestamp (ISO 8601) when a listing provides one. */
  lastModified?: string | null;
};

export type FileTreeNode = TreeNode & {
  /** Display-only grouping of individually backed-up roots; never a restore path. */
  restoreGroupPaths?: readonly string[];
  restoreGroupPath?: string;
  children: FileTreeNode[];
  /** Local source attribute exclusion, separate from path-filter selection. */
  attributeExclusion?: string;
  evalState: TreeEvalEnum;
  isIndeterminate: boolean;
  /** A backed-up folder with an explicitly excluded path somewhere below it. */
  hasExcludedDescendants?: boolean;
  isSearchMatch?: boolean;
  isGenerated?: boolean;
  hasChildrenInSearch?: boolean;
  customIcon?: string;
  remoteSource?: RemoteSource;
};

export type RemoteSource = {
  mount: string;
  prefix: string;
  url: string;
  type: string;
  path: string;
};

// The virtual root also represents the drive list on Windows.
export const ROOTPATH = '/';
