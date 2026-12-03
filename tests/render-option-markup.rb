# frozen_string_literal: true

# Renders theme snippets with Liquid 5.5.0, the open-source release whose
# Variable#render_to_output_buffer appends the value with to_s and whose
# Context leaves global_filter nil (no HTML escape). Shopify-only tags that
# do not transform these strings are registered so the {{ }} outputs still
# go through that renderer: form yields its body, schema emits nothing,
# and missing snippets render as empty.

require 'json'
require 'liquid'

raise "expected liquid 5.5.0, got #{Liquid::VERSION}" unless Liquid::VERSION == '5.5.0'

class EmptyFileSystem
  def read_template_file(_template_path)
    ''
  end
end

class PassThroughBlock < Liquid::Block
  def render(context)
    super
  end
end

class SilentBlock < Liquid::Block
  def render(_context)
    ''
  end
end

Liquid::Template.file_system = EmptyFileSystem.new
Liquid::Template.register_tag('form', PassThroughBlock)
Liquid::Template.register_tag('schema', SilentBlock)

ROOT = File.expand_path('..', __dir__)

def render_file(relative, assigns)
  source = File.read(File.join(ROOT, relative))
  template = Liquid::Template.parse(source)
  html = template.render(assigns)
  {
    'html' => html,
    'errors' => template.errors.map { |error| error.message }
  }
end

payloads = JSON.parse(ENV.fetch('OPTION_MARKUP_PAYLOADS'))
option_payload = payloads.fetch('option')
title_payload = payloads.fetch('title')
name_payload = payloads.fetch('name')

variant = {
  'id' => 7,
  'title' => title_payload,
  'available' => true,
  'price' => 2500,
  'option1' => option_payload,
  'option2' => 'Azure',
  'option3' => 'Cotton',
  'url' => '/products/hat?variant=7'
}
product = {
  'id' => 7,
  'title' => 'Hat',
  'url' => '/products/hat',
  'has_only_default_variant' => false,
  'variants' => [variant],
  'selected_or_first_available_variant' => variant,
  'featured_media' => { 'alt' => 'hat' },
  'options_with_values' => [
    {
      'name' => name_payload,
      'position' => 1,
      'selected_value' => option_payload,
      'values' => [option_payload, 'Blue']
    }
  ]
}
upsell_product = product.merge(
  'metafields' => { 'custom' => { 'upsell_products' => { 'value' => [product] } } }
)
line_item = {
  'id' => 'line-1',
  'title' => 'Hat',
  'quantity' => 1,
  'gift_card' => false,
  'product' => product,
  'variant' => variant,
  'image' => nil,
  'line_level_discount_allocations' => []
}

results = {
  'product-variants' => render_file('src/snippets/product-variants.liquid', {
    'product' => product,
    'form_id' => 'product-form-7',
    'settings' => { 'hide_variants' => false }
  }),
  'back-in-stock' => render_file('src/snippets/back-in-stock.liquid', {
    'variants' => [variant],
    'product' => product,
    'section' => { 'id' => 'bis' },
    'customer' => nil,
    'form' => {}
  }),
  'cart-items' => render_file('src/snippets/cart-items.liquid', {
    'cart' => { 'items' => [line_item] },
    'settings' => {}
  }),
  'upsell' => render_file('src/sections/main-product-upsell.liquid', {
    'product' => upsell_product,
    'settings' => { 'upsell_add_button' => 'Add' }
  }),
  'customer-order' => render_file('src/sections/main-customers-order.liquid', {
    'order' => { 'line_items' => [line_item] },
    'line_item' => line_item
  }),
  'quick-buy' => render_file('src/snippets/quick-buy-multi-variant.liquid', {
    'product' => product,
    'settings' => {
      'multi_variant_scheme' => 'scheme-1',
      'quick_add_to_cart_behavior' => 'page',
      'quick_add_to_cart_position' => 'right',
      'cart_icon' => 'cart'
    }
  })
}

puts JSON.generate(results)
