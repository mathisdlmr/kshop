"""Checks the gRPC requests and translates them for the store."""

import logging
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID

import grpc
from kshop.analytics.v1 import analytics_pb2 as pb
from kshop.analytics.v1 import analytics_pb2_grpc as pb_grpc
from opentelemetry.instrumentation.grpc import server_interceptor

import store

log = logging.getLogger("grpc")


# An exception is logged by the gRPC library, and the caller gets UNKNOWN.
class AnalyticsServer(pb_grpc.AnalyticsServiceServicer):
    def __init__(self, pool):
        self.pool = pool

    def GetSalesStats(self, request, context):
        with self.pool.connection() as connection:
            created, confirmed, cancelled, revenue_cents = store.count_orders(connection)
            top_products = store.top_products(connection)
        return pb.GetSalesStatsResponse(
            created_orders=created,
            confirmed_orders=confirmed,
            cancelled_orders=cancelled,
            revenue_cents=revenue_cents,
            top_products=[
                pb.ProductSales(product_id=id, name=name, quantity=quantity, revenue_cents=cents)
                for id, name, quantity, cents in top_products
            ],
        )

    def GetRecommendations(self, request, context):
        try:
            product_id = UUID(request.product_id)
        except ValueError:
            log.warning("call refused: product_id is not a UUID")
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "product_id is not a UUID")
        with self.pool.connection() as connection:
            product_ids = store.bought_together(connection, product_id)
        return pb.GetRecommendationsResponse(product_ids=product_ids)


def serve_grpc(port, pool):
    # The interceptor makes a span for each call.
    server = grpc.server(ThreadPoolExecutor(max_workers=10), interceptors=[server_interceptor()])
    pb_grpc.add_AnalyticsServiceServicer_to_server(AnalyticsServer(pool), server)
    server.add_insecure_port(f"0.0.0.0:{port}")
    server.start()
    log.info("receiving calls", extra={"port": port})
    return server
