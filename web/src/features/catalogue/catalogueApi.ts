import { api } from '../../app/api';
import type { CreateProductInput, Product, ProductSummary } from './types';

export interface ProductWrite {
  id: string;
  /** Below /catalogue/products/:id, e.g. "/rules". Empty for the product itself. */
  path: string;
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: object;
}

export const catalogueApi = api.injectEndpoints({
  endpoints: (builder) => ({
    listProducts: builder.query<ProductSummary[], { includeArchived: boolean }>({
      query: ({ includeArchived }) => `/catalogue/products${includeArchived ? '?includeArchived=true' : ''}`,
      providesTags: ['CardProduct'],
    }),
    getProduct: builder.query<Product, string>({
      query: (id) => `/catalogue/products/${id}`,
      providesTags: ['CardProduct'],
    }),
    createProduct: builder.mutation<Product, CreateProductInput>({
      query: (body) => ({ url: '/catalogue/products', method: 'POST', body }),
      invalidatesTags: ['CardProduct'],
    }),
    // Every change to a product (rules, caps, offers, ...) returns the whole product.
    changeProduct: builder.mutation<Product, ProductWrite>({
      query: ({ id, path, method, body }) => ({ url: `/catalogue/products/${id}${path}`, method, body }),
      invalidatesTags: ['CardProduct', 'CardUsage'],
    }),
  }),
});

export const { useListProductsQuery, useGetProductQuery, useCreateProductMutation, useChangeProductMutation } = catalogueApi;
