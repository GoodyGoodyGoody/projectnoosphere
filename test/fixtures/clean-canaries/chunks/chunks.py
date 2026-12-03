def chunks(items, size):
    """Split items into lists of at most size items, in order; the last list may be shorter."""
    return [items[i:i + size] for i in range(0, len(items), size)]
