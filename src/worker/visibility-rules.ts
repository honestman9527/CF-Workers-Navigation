import type { Visibility } from '../shared/api/types';

export type CategoryVisibilityNode<K extends string | number = number> = {
  key: K;
  parentKey: K | null;
  visibility: Visibility;
};

export type ResolvedCategoryHierarchy<K extends string | number = string> = {
  root: K;
  depth: number;
  effectiveVisibility: Visibility;
};

/** 计算单个分类在给定父级有效权限下的有效权限（父级私有优先于后代显式公开）。 */
export function computeCategoryEffectiveVisibility(
  ownVisibility: Visibility,
  parentEffectiveVisibility?: Visibility | null,
): Visibility {
  return ownVisibility === 'private' || parentEffectiveVisibility === 'private'
    ? 'private'
    : 'public';
}

/** 计算单个书签在给定所属分类有效权限下的有效权限。 */
export function computeBookmarkEffectiveVisibility(
  ownVisibility: Visibility,
  categoryEffectiveVisibility?: Visibility | null,
): Visibility {
  return ownVisibility === 'private' || categoryEffectiveVisibility === 'private'
    ? 'private'
    : 'public';
}

/**
 * 线性计算无环分类树中每个节点的根节点、深度（根为 1）与继承后的有效可见性。
 * 若父节点不在节点集合中，将其视为已断开的根起算；若存在环则自动截断避免死循环。
 */
export function resolveCategoryHierarchy<K extends string | number>(
  nodes: ReadonlyArray<CategoryVisibilityNode<K>>,
): Map<K, ResolvedCategoryHierarchy<K>> {
  const byKey = new Map<K, CategoryVisibilityNode<K>>();
  for (const node of nodes) byKey.set(node.key, node);

  const resolved = new Map<K, ResolvedCategoryHierarchy<K>>();
  for (const node of nodes) {
    if (resolved.has(node.key)) continue;
    const chain: K[] = [];
    const visiting = new Set<K>();
    let cursor: K | null = node.key;
    while (cursor !== null && byKey.has(cursor) && !resolved.has(cursor) && !visiting.has(cursor)) {
      visiting.add(cursor);
      chain.push(cursor);
      cursor = byKey.get(cursor)!.parentKey;
    }
    let ancestor = cursor !== null ? resolved.get(cursor) : undefined;
    for (let index = chain.length - 1; index >= 0; index -= 1) {
      const currentKey = chain[index];
      const currentNode = byKey.get(currentKey)!;
      ancestor = {
        root: ancestor?.root ?? currentKey,
        depth: (ancestor?.depth ?? 0) + 1,
        effectiveVisibility: computeCategoryEffectiveVisibility(
          currentNode.visibility,
          ancestor?.effectiveVisibility,
        ),
      };
      resolved.set(currentKey, ancestor);
    }
  }
  return resolved;
}

/** 计算分类树中每个节点的有效可见性映射（适用于两层树及任意无环分类树）。 */
export function resolveCategoryEffectiveVisibilities<K extends string | number>(
  nodes: ReadonlyArray<CategoryVisibilityNode<K>>,
): Map<K, Visibility> {
  const hierarchy = resolveCategoryHierarchy(nodes);
  const effective = new Map<K, Visibility>();
  for (const [key, info] of hierarchy) {
    effective.set(key, info.effectiveVisibility);
  }
  return effective;
}

/**
 * 实体（分类或书签）脱离原私有祖先路径迁移/复制/合并/拍平时的显式私有固化规则：
 * 原路径下有效为私有、而新目标父级（未分类视为 public）不提供私有保护时，固化为显式 private；
 * 否则保持实体自身原有的显式 visibility。
 */
export function solidifyVisibility(options: {
  currentVisibility: Visibility;
  sourceEffectiveVisibility: Visibility;
  targetParentEffectiveVisibility?: Visibility | null;
}): Visibility {
  if (
    options.sourceEffectiveVisibility === 'private' &&
    options.targetParentEffectiveVisibility !== 'private'
  ) {
    return 'private';
  }
  return options.currentVisibility;
}

/**
 * 面向导入场景的可选可见性固化：
 * 当导入记录未显式提供 visibility（undefined）时，若脱离原私有路径则固化为 private，
 * 否则按需回退到 fallbackVisibility 或保持 undefined（交由增量更新保留现值）。
 */
export function solidifyOptionalVisibility(options: {
  currentVisibility?: Visibility;
  fallbackVisibility?: Visibility;
  sourceEffectiveVisibility: Visibility;
  targetParentEffectiveVisibility?: Visibility | null;
}): Visibility | undefined {
  if (
    options.sourceEffectiveVisibility === 'private' &&
    options.targetParentEffectiveVisibility !== 'private'
  ) {
    return 'private';
  }
  return options.currentVisibility ?? options.fallbackVisibility;
}

/**
 * 删除分类时的纯领域固化决策：
 * - 子分类上移到被删分类的父级：若被删分类原本有效私有且新父级不私有，子分类须固化为显式私有。
 * - 直属书签转入未分类或软删进回收站（目标均无私有保护）：若被删分类原本有效私有，书签须固化为显式私有。
 */
export function resolveCategoryDeleteSolidification(
  deletedCategoryEffectiveVisibility: Visibility,
  deletedParentEffectiveVisibility?: Visibility | null,
): { solidifyChildren: boolean; solidifyBookmarks: boolean } {
  const solidifyChildren =
    solidifyVisibility({
      currentVisibility: 'public',
      sourceEffectiveVisibility: deletedCategoryEffectiveVisibility,
      targetParentEffectiveVisibility: deletedParentEffectiveVisibility,
    }) === 'private';
  const solidifyBookmarks =
    solidifyVisibility({
      currentVisibility: 'public',
      sourceEffectiveVisibility: deletedCategoryEffectiveVisibility,
      targetParentEffectiveVisibility: 'public',
    }) === 'private';
  return { solidifyChildren, solidifyBookmarks };
}
