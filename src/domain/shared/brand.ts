declare const brand: unique symbol

/**
 * 値オブジェクトの型を、元の型（number など）と区別するための印。実行時には何も持たない。
 *
 * 値オブジェクトはクラスにせず、素の値にこの印を付けて表す。通信（binarypack）や保存（JSON）を
 * 通るとクラスのインスタンスは素のオブジェクトに変わるので、最初から素のデータで扱う。
 */
export type Brand<T, B extends string> = T & { readonly [brand]: B }
