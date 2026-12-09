import React, { useEffect, useState, useCallback } from 'react';
import {
  View,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  Alert,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { apiService } from '@services/index';
import type { RootStackParamList } from '@navigation/types';

const SEEN_ORDERS_KEY = 'seen_order_ids';

interface SalesAudit {
  id: string;
  orderId: string;
  productId: string;
  productName: string;
  categoryName?: string | null;
  variantTags: string | null;
  set: string | null;
  collectorNumber: string | null;
  conditionName: string | null;
  languageName: string | null;
  finishName: string | null;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  customerName: string;
  customerLastName: string;
  customerEmail: string;
  customerPhone: string;
  customerDni: string | null;
  deliveryType: string | null;
  shippingStreet: string | null;
  shippingStreetNumber: string | null;
  shippingBranchManual: boolean | null;
  shippingFloor: string | null;
  shippingApartment: string | null;
  shippingCity: string | null;
  shippingProvince: string | null;
  shippingPostalCode: string | null;
  paymentMethod: string | null;
  saleDate: string;
  status: string;
  notes: string | null;
}

interface GroupedOrder {
  orderId: string;
  saleDate: string;
  customerName: string;
  customerLastName: string;
  customerEmail: string;
  customerPhone: string;
  customerDni: string | null;
  deliveryType: string | null;
  shippingStreet: string | null;
  shippingStreetNumber: string | null;
  shippingBranchManual: boolean | null;
  shippingFloor: string | null;
  shippingApartment: string | null;
  shippingCity: string | null;
  shippingProvince: string | null;
  shippingPostalCode: string | null;
  paymentMethod: string | null;
  total: number;
  items: SalesAudit[];
  status: string;
  isNew: boolean;
}

type Props = NativeStackScreenProps<RootStackParamList, 'Orders'>;

const getItemCategoryName = (item: SalesAudit): string => {
  const savedCategory = item.categoryName?.trim();
  return savedCategory || 'Sin categoría';
};

const compareTextWithMissingLast = (
  leftValue: string | null | undefined,
  rightValue: string | null | undefined
): number => {
  const left = leftValue?.trim();
  const right = rightValue?.trim();
  if (!left && !right) return 0;
  if (!left) return 1;
  if (!right) return -1;
  return left.localeCompare(right, 'es', { sensitivity: 'base' });
};

const sortOrderItems = (items: SalesAudit[]): SalesAudit[] =>
  [...items].sort((left, right) =>
    compareTextWithMissingLast(getItemCategoryName(left), getItemCategoryName(right))
    || compareTextWithMissingLast(left.set, right.set)
    || compareTextWithMissingLast(left.productName, right.productName)
    || left.unitPrice - right.unitPrice
    || left.id.localeCompare(right.id)
  );

const summarizeProductCategories = (items: SalesAudit[]): string => {
  const totals = new Map<string, { name: string; quantity: number }>();
  items.forEach(item => {
    const name = getItemCategoryName(item);
    const key = name.toLowerCase();
    const current = totals.get(key);
    totals.set(key, {
      name: current?.name ?? name,
      quantity: (current?.quantity ?? 0) + item.quantity,
    });
  });

  return [...totals.values()]
    .sort((left, right) => left.name.localeCompare(right.name, 'es', { sensitivity: 'base' }))
    .map(({ name, quantity }) => `${name}: ${quantity}`)
    .join(' · ');
};

export const OrdersScreen: React.FC<Props> = ({ navigation, route }) => {
  const [audits, setAudits] = useState<SalesAudit[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [seenOrderIds, setSeenOrderIds] = useState<Set<string>>(new Set());
  const [expandedOrder, setExpandedOrder] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [copiedOrderId, setCopiedOrderId] = useState<string | null>(null);

  const loadSeenOrders = async (): Promise<Set<string>> => {
    try {
      const stored = await AsyncStorage.getItem(SEEN_ORDERS_KEY);
      return stored ? new Set(JSON.parse(stored)) : new Set();
    } catch {
      return new Set();
    }
  };

  const markOrderAsSeen = async (orderId: string) => {
    const updated = new Set(seenOrderIds);
    updated.add(orderId);
    setSeenOrderIds(updated);
    try {
      await AsyncStorage.setItem(SEEN_ORDERS_KEY, JSON.stringify([...updated]));
    } catch {
      console.warn('[OrdersScreen] AsyncStorage save failed for seen orders');
    }
  };

  const fetchAudits = useCallback(async () => {
    try {
      const data = await apiService.getAllSalesAudits();
      setAudits(data);
    } catch (error) {
      console.error('Error al cargar pedidos:', error);
    }
  }, []);

  useEffect(() => {
    const init = async () => {
      setLoading(true);
      const seen = await loadSeenOrders();
      setSeenOrderIds(seen);
      await fetchAudits();
      setLoading(false);
    };
    init();
  }, []);

  // Si se llegó a esta pantalla desde el tap de una notificación de "Pedido recibido" (ver
  // navigateToOrder en App.tsx), dejar ese pedido específico ya desplegado apenas carguen los
  // pedidos, en vez de que el admin tenga que buscarlo y tocarlo a mano.
  const targetOrderId = route.params?.orderId;
  useEffect(() => {
    if (!targetOrderId || audits.length === 0) return;
    if (!audits.some((a) => a.orderId === targetOrderId)) return;
    setExpandedOrder(targetOrderId);
    markOrderAsSeen(targetOrderId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetOrderId, audits]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchAudits();
    setRefreshing(false);
  }, [fetchAudits]);

  const groupOrders = (): GroupedOrder[] => {
    const grouped: { [key: string]: SalesAudit[] } = {};
    audits.forEach((audit) => {
      if (!grouped[audit.orderId]) grouped[audit.orderId] = [];
      grouped[audit.orderId].push(audit);
    });

    return Object.entries(grouped)
      .map(([orderId, items]) => ({
        orderId,
        saleDate: items[0].saleDate,
        customerName: items[0].customerName,
        customerLastName: items[0].customerLastName,
        customerEmail: items[0].customerEmail,
        customerPhone: items[0].customerPhone,
        customerDni: items[0].customerDni ?? null,
        deliveryType: items[0].deliveryType ?? null,
        shippingStreet: items[0].shippingStreet ?? null,
        shippingStreetNumber: items[0].shippingStreetNumber ?? null,
        shippingBranchManual: items[0].shippingBranchManual ?? false,
        shippingFloor: items[0].shippingFloor ?? null,
        shippingApartment: items[0].shippingApartment ?? null,
        shippingCity: items[0].shippingCity ?? null,
        shippingProvince: items[0].shippingProvince ?? null,
        shippingPostalCode: items[0].shippingPostalCode ?? null,
        paymentMethod: items[0].paymentMethod ?? null,
        total: items.reduce((sum, item) => sum + item.subtotal, 0),
        items,
        status: items[0].status,
        isNew: !seenOrderIds.has(orderId),
      }))
      .sort((a, b) => new Date(b.saleDate).getTime() - new Date(a.saleDate).getTime());
  };

  const handleFinalizeOrder = async (orderId: string) => {
    setActionLoading(orderId + '_finalize');
    try {
      await apiService.finalizeOrder(orderId);
      await fetchAudits();
    } catch (error) {
      console.error('Error al finalizar pedido:', error);
      Alert.alert('Error', 'No se pudo finalizar el pedido. Intenta nuevamente.');
    } finally {
      setActionLoading(null);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    setActionLoading(orderId + '_cancel');
    try {
      await apiService.cancelOrder(orderId);
      await fetchAudits();
    } catch (error) {
      console.error('Error al cancelar pedido:', error);
      Alert.alert('Error', 'No se pudo cancelar el pedido. Intenta nuevamente.');
    } finally {
      setActionLoading(null);
    }
  };

  const handleToggleOrder = (orderId: string) => {
    if (expandedOrder !== orderId) {
      markOrderAsSeen(orderId);
      setExpandedOrder(orderId);
    } else {
      setExpandedOrder(null);
    }
  };

  const skipWords = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'a', 'en']);
  const toTitleCase = (s: string | null | undefined) =>
    s ? s.trim().toLowerCase().split(/\s+/)
        .map(w => skipWords.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ')
      : '';

  const buildOrderText = (order: GroupedOrder) =>
    [
      `Nombre: ${toTitleCase(order.customerName)} ${toTitleCase(order.customerLastName)}`,
      (order.customerDni ? `DNI: ${order.customerDni}` : ''),
      (order.customerPhone ? `Telefono: ${order.customerPhone}` : ''),
      (order.customerEmail ? `Email: ${order.customerEmail}` : ''),
      `Direccion: `
        + (order.deliveryType === 'RETIRO_RAMOS' ? `(Retiro en Ramos Mejia) ` : '')
        + (order.deliveryType === 'RETIRO_FRANCISCO' ? `(Retiro en Francisco Alvarez) ` : '')
        + (order.deliveryType === 'ENVIO_DOMICILIO' ? `(Envío a domicilio) ` : '')
        + (order.deliveryType === 'ENVIO_ANDREANI' ? `(Envío a sucursal Andreani) ` : '')
        + `${[toTitleCase(order.shippingStreet), order.shippingStreetNumber].filter(Boolean).join(' ')}`
        + (order.deliveryType === 'ENVIO_DOMICILIO' && order.shippingFloor
          ? `, Piso ${order.shippingFloor}` : '')
        + (order.deliveryType === 'ENVIO_DOMICILIO' && order.shippingApartment
          ? `, Departamento ${order.shippingApartment}` : '')
        + (order.shippingCity ? `, ${toTitleCase(order.shippingCity)}` : '')
        + (order.shippingProvince ? `, ${toTitleCase(order.shippingProvince)}` : ''),
      (order.shippingPostalCode ? `Codigo postal: ${order.shippingPostalCode}` : ''),
      (order.shippingBranchManual ? 'Sucursal ingresada manualmente' : ''),
      (order.shippingBranchManual ? 'REVISAR: confirmar que sea un punto habilitado antes de despachar' : ''),
      (order.total ? `Costo total: $${order.total}` : ''),
    ].filter(Boolean).join('\n');

  const handleCopyOrder = async (order: GroupedOrder) => {
    await Clipboard.setStringAsync(buildOrderText(order));
    setCopiedOrderId(order.orderId);
    setTimeout(() => setCopiedOrderId(null), 2000);
  };

  const formatDate = (dateStr: string) =>
    new Date(dateStr).toLocaleDateString('es-ES', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });

  const formatPrice = (value: number) =>
    `ARS$ ${value.toLocaleString('es-ES')}`;

  if (loading) {
    return (
      <View style={styles.centerContainer}>
        <ActivityIndicator size="large" color="#3b82f6" />
      </View>
    );
  }

  const grouped = groupOrders();
  const newCount = grouped.filter((o) => o.isNew).length;

  return (
    <ScrollView
      style={styles.container}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
    >
      {newCount > 0 && (
        <View style={styles.header}>
          <View style={styles.newBadge}>
            <Text style={styles.newBadgeText}>{newCount} nuevos</Text>
          </View>
        </View>
      )}

      {grouped.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyText}>No hay pedidos aún</Text>
        </View>
      ) : (
        <View style={styles.list}>
          {grouped.map((order) => {
            const isExpanded = expandedOrder === order.orderId;
            return (
              <View
                key={order.orderId}
                style={[styles.card, order.isNew && styles.cardNew]}
              >
                {/* Header de la tarjeta */}
                <TouchableOpacity
                  style={styles.cardHeader}
                  onPress={() => handleToggleOrder(order.orderId)}
                  activeOpacity={0.7}
                >
                  <View style={styles.cardHeaderLeft}>
                    {order.isNew && (
                      <View style={styles.dot} />
                    )}
                    <View>
                      <Text style={styles.customerName}>
                        {order.customerName} {order.customerLastName}
                      </Text>
                      <Text style={styles.orderDate}>{formatDate(order.saleDate)}</Text>
                      {order.shippingBranchManual && (
                        <Text style={styles.branchReviewBadge}>Revisar sucursal manual</Text>
                      )}
                    </View>
                  </View>
                  <View style={styles.cardHeaderRight}>
                    <Text style={styles.orderTotal}>{formatPrice(order.total)}</Text>
                    <View style={[
                      styles.statusBadge,
                      order.status === 'PENDING' && styles.statusPending,
                      order.status === 'COMPLETED' && styles.statusCompleted,
                      order.status === 'CANCELED' && styles.statusCanceled,
                    ]}>
                      <Text style={styles.statusText}>
                        {order.status === 'PENDING' ? 'Pendiente'
                          : order.status === 'COMPLETED' ? 'Completado'
                          : 'Cancelado'}
                      </Text>
                    </View>
                    <Text style={styles.chevron}>{isExpanded ? '▲' : '▼'}</Text>
                  </View>
                </TouchableOpacity>

                {/* Contenido expandible */}
                {isExpanded && (
                  <View style={styles.cardBody}>
                    {order.shippingBranchManual && (
                      <View style={styles.branchReviewNotice}>
                        <Text style={styles.branchReviewNoticeText}>
                          Sucursal ingresada manualmente. Verificar que sea un punto habilitado antes de despachar.
                        </Text>
                      </View>
                    )}
                    {/* Datos del cliente + envío — toca para copiar todo */}
                    <TouchableOpacity
                      onPress={() => handleCopyOrder(order)}
                      activeOpacity={0.7}
                    >
                      <View style={styles.customerSection}>
                        <View style={styles.copyBlockHeader}>
                          <Text style={styles.sectionLabel}>DATOS DEL PEDIDO</Text>
                          <Text style={styles.copyHint}>
                            {copiedOrderId === order.orderId ? '✓ Copiado' : 'Tocar para copiar'}
                          </Text>
                        </View>
                        <Text style={styles.detailText}>
                          {buildOrderText(order)}
                        </Text>
                      </View>
                    </TouchableOpacity>

                    {/* Método de pago — separado del bloque copiable */}
                    {order.paymentMethod && (
                      <View style={styles.customerSection}>
                        <Text style={styles.sectionLabel}>MÉTODO DE PAGO</Text>
                        <Text style={styles.detailText}>
                          {order.paymentMethod === 'EFECTIVO' ? 'Efectivo' : 'Transferencia'}
                        </Text>
                      </View>
                    )}

                    {/* Productos */}
                    <View style={styles.productsSection}>
                      <Text style={styles.sectionLabel}>PRODUCTOS</Text>
                      <Text style={styles.productCategorySummary}>
                        {summarizeProductCategories(order.items)}
                      </Text>
                      {sortOrderItems(order.items).map((item) => {
                        const variantTagsSuffix = item.variantTags
                          ? item.variantTags.split(', ').map(tag => ` (${tag})`).join('')
                          : '';
                        const variantLabel = [
                          item.set,
                          item.collectorNumber ? `#${item.collectorNumber}` : null,
                          item.conditionName,
                          item.languageName,
                          item.finishName,
                        ]
                          .filter(Boolean)
                          .join(' · ');
                        return (
                          <View key={item.id} style={styles.productRow}>
                            <View style={styles.productInfo}>
                              <View style={{ flex: 1 }}>
                                <Text style={styles.productName}>{item.productName}{variantTagsSuffix}</Text>
                                {variantLabel && (
                                  <Text style={styles.productVariant}>{variantLabel}</Text>
                                )}
                              </View>
                              <Text style={styles.productQty}>x{item.quantity}</Text>
                            </View>
                            <Text style={styles.productPrice}>
                              {formatPrice(item.unitPrice)}
                            </Text>
                          </View>
                        );
                      })}
                    </View>

                    {/* Total */}
                    <View style={styles.totalRow}>
                      <Text style={styles.totalLabel}>Total</Text>
                      <Text style={styles.totalValue}>{formatPrice(order.total)}</Text>
                    </View>

                    {/* Acciones (solo PENDING) */}
                    {order.status === 'PENDING' && (
                      <View style={styles.actionsRow}>
                        <TouchableOpacity
                          style={[styles.actionButton, styles.cancelButton]}
                          onPress={() => handleCancelOrder(order.orderId)}
                          disabled={actionLoading !== null}
                        >
                          <Text style={styles.cancelButtonText}>
                            {actionLoading === order.orderId + '_cancel' ? 'Cancelando...' : 'Cancelar'}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.actionButton, styles.finalizeButton]}
                          onPress={() => handleFinalizeOrder(order.orderId)}
                          disabled={actionLoading !== null}
                        >
                          <Text style={styles.finalizeButtonText}>
                            {actionLoading === order.orderId + '_finalize' ? 'Finalizando...' : 'Finalizar'}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                )}
              </View>
            );
          })}
        </View>
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f9fafb',
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 20,
  },
  newBadge: {
    backgroundColor: '#ef4444',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  newBadgeText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    paddingTop: 60,
  },
  emptyText: {
    fontSize: 16,
    color: '#9ca3af',
  },
  list: {
    paddingHorizontal: 16,
    paddingBottom: 24,
    gap: 12,
  },
  card: {
    backgroundColor: '#fff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    overflow: 'hidden',
  },
  cardNew: {
    borderColor: '#3b82f6',
    borderWidth: 1.5,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
  },
  cardHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#3b82f6',
  },
  customerName: {
    fontSize: 15,
    fontWeight: '600',
    color: '#1f2937',
  },
  orderDate: {
    fontSize: 12,
    color: '#9ca3af',
    marginTop: 2,
  },
  branchReviewBadge: {
    color: '#b45309',
    fontSize: 11,
    fontWeight: '700',
    marginTop: 3,
  },
  branchReviewNotice: {
    backgroundColor: '#fffbeb',
    borderColor: '#f59e0b',
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    gap: 10,
  },
  branchReviewNoticeText: {
    color: '#92400e',
    fontSize: 13,
    fontWeight: '600',
  },
  cardHeaderRight: {
    alignItems: 'flex-end',
    gap: 4,
  },
  orderTotal: {
    fontSize: 15,
    fontWeight: '700',
    color: '#1f2937',
  },
  chevron: {
    fontSize: 10,
    color: '#9ca3af',
  },
  cardBody: {
    borderTopWidth: 1,
    borderTopColor: '#f3f4f6',
    padding: 16,
    gap: 16,
  },
  customerSection: {
    gap: 4,
  },
  copyBlockHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 2,
  },
  copyHint: {
    fontSize: 10,
    color: '#9ca3af',
    fontStyle: 'italic',
  },
  sectionLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#9ca3af',
    letterSpacing: 1,
    marginBottom: 6,
  },
  detailText: {
    fontSize: 14,
    color: '#4b5563',
  },
  productsSection: {
    gap: 4,
  },
  productCategorySummary: {
    fontSize: 12,
    color: '#6b7280',
    marginBottom: 4,
  },
  productRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#f3f4f6',
  },
  productInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  productName: {
    fontSize: 14,
    color: '#1f2937',
  },
  productVariant: {
    fontSize: 12,
    color: '#9ca3af',
    marginTop: 1,
  },
  productQty: {
    fontSize: 13,
    color: '#6b7280',
    fontWeight: '600',
  },
  productPrice: {
    fontSize: 14,
    color: '#4b5563',
    fontWeight: '500',
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 8,
  },
  totalLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: '#1f2937',
  },
  totalValue: {
    fontSize: 16,
    fontWeight: '700',
    color: '#1f2937',
  },
  statusBadge: {
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    alignSelf: 'flex-end',
  },
  statusPending: {
    backgroundColor: '#fef3c7',
  },
  statusCompleted: {
    backgroundColor: '#d1fae5',
  },
  statusCanceled: {
    backgroundColor: '#fee2e2',
  },
  statusText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#374151',
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    paddingTop: 8,
  },
  actionButton: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  cancelButton: {
    borderWidth: 1,
    borderColor: '#ef4444',
  },
  cancelButtonText: {
    color: '#ef4444',
    fontWeight: '600',
    fontSize: 14,
  },
  finalizeButton: {
    backgroundColor: '#3b82f6',
  },
  finalizeButtonText: {
    color: '#fff',
    fontWeight: '600',
    fontSize: 14,
  },
});
