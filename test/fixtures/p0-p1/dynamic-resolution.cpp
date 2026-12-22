void persist(int value) {}
void dispatch() {
  void (*handler)(int) = &persist;
  handler(1);
}
